using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    public Func<string,string> Recall = _ => null;
    public Action<string,string> Remember = (_, __) => {};
    readonly Dictionary<string,JObject> metadata = new Dictionary<string,JObject>();
    readonly Dictionary<string,JToken[]> picks = new Dictionary<string,JToken[]>();
    JToken[] publicPicks = Array.Empty<JToken>();
    int reel;
    bool featured, suspended;
    string clip, previewKey;
    long lastBrowse = -1000;
    bool racing;
    CancellationTokenSource preview;
    public Task PreviewReady { get; private set; } = Task.CompletedTask;
    public Task PicksReady { get; private set; } = Task.CompletedTask;
    string PickerId => profile >= profiles.Count ? null : (string)profiles[profile]["_id"];
    bool titlesDirty, loaded;
    long titlesSaved;

    // Details of titles the remote has rested on, kept so the next visit shows them without asking again.
    void SaveTitles(long now)
    {
        titlesDirty = false;
        titlesSaved = now;
        var known = new JObject();
        foreach (var pair in metadata.Skip(Math.Max(0, metadata.Count - 300))) known[pair.Key] = pair.Value;
        disk.Write("titles", known);
    }

    JToken PickerItem
    {
        get
        {
            if (PickerId == null) return null;
            var personal = picks.TryGetValue(PickerId, out var items) && items.Length > 0;
            if (!personal) items = publicPicks;
            return items.Length == 0 ? null : items[(reel + (personal ? 0 : profile * 3)) % items.Length];
        }
    }

    async Task LoadPicks()
    {
        foreach (var p in profiles)
        {
            var id = (string)p["_id"];
            try
            {
                var cached = Recall("picks-" + id);
                if (cached != null) picks[id] = JArray.Parse(cached).ToArray();
            }
            catch (Exception) { /* A corrupt cache must never prevent sign-in. */ }
        }
        Redraw();
        if (publicPicks.Length > 0) return;
        try
        {
            var data = await api.Catalog("starter", default);
            publicPicks = ArrayOf(data["items"]).Where(i => Api.Id(i)?.StartsWith("tt") == true).Take(24).ToArray();
            if (Page == Screen.Profiles) Redraw();
        }
        catch (Exception) { /* Profiles still work without catalog access. */ }
    }

    // The signed-out picker may display public recommendations, never a history row or a reason.
    void KeepPicks(string id, HomeData data)
    {
        var cards = data.Recs.SelectMany(r => ArrayOf(r["items"])).Where(i => Api.Id(i)?.StartsWith("tt") == true)
            .GroupBy(Api.Id).Select(g => g.First()).Take(8)
            .Select(i => (JToken)new JObject { ["id"] = Api.Id(i), ["type"] = i["type"], ["name"] = i["name"] }).ToArray();
        if (cards.Length == 0) return;
        picks[id] = cards;
        Remember("picks-" + id, new JArray(cards).ToString(Formatting.None));
    }

    JToken PreviewItem => suspended || busy || opening != null ? null : Page == Screen.Profiles ? PickerItem :
        Page == Screen.Title ? title : Page == Screen.Browse && tab == 0 && !top ? Selected : null;

    public void SyncPreview()
    {
        var item = PreviewItem;
        string key = item == null ? null : $"{Page}/{profile}/{tab}/{Row}/{featured}/{Api.Id(item)}";
        if (key == previewKey) return;
        var now = clock.ElapsedMilliseconds;
        racing = item != null && Page == Screen.Browse && now-lastBrowse < 135;
        if (item != null && Page == Screen.Browse) lastBrowse = now;
        previewKey = key;
        preview?.Cancel();
        preview?.Dispose();
        preview = null;
        clip = null;
        if (item == null) return;
        preview = new CancellationTokenSource();
        PreviewReady = Rest(item, preview.Token);
    }

    public void ResumeApp()
    {
        suspended = false;
        ConnectPhone();
        if (PairingScreen) StartPairing();
        Redraw();
    }
    public void EndPreview()
    {
        if (Page == Screen.Profiles) { reel++; previewKey = null; }
        clip = null;
        Redraw();
    }

    // Only keep signed links in memory. A batch covers the neighbouring posters without opening
    // extra video decoders or downloading their movies. A missing trailer gets a short retry window.
    readonly Dictionary<string,(string url,long until)> clips = new Dictionary<string,(string,long)>();

    async Task ShowClip(string id, CancellationToken ct)
    {
        if (!id.StartsWith("tt")) return;
        var dwell = Task.Delay(550, ct);
        long now = clock.ElapsedMilliseconds;
        bool Ready(string key) => clips.TryGetValue(key, out var hit) && hit.until > now;
        if (!Ready(id))
        {
            var ids = new List<string> { id };
            if (Page == Screen.Browse && !featured && Current != null)
            {
                foreach (int i in new[] { Current.Column+1, Current.Column-1 })
                {
                    if (i < 0 || i >= Current.Items.Length) continue;
                    string near = Api.Id(Current.Items[i]);
                    if (near?.StartsWith("tt") == true && !Ready(near) && !ids.Contains(near)) ids.Add(near);
                }
            }
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(5000);
                var data = await api.Data("trailers?ids=" + string.Join(",", ids.Select(Uri.EscapeDataString)), timeout.Token, false);
                ct.ThrowIfCancellationRequested();
                foreach (var key in ids)
                {
                    var file = ArrayOf(data.FirstOrDefault(t => (string)t["id"] == key)?["files"])
                        .Where(t => Uri.TryCreate((string)t["url"], UriKind.Absolute, out var u) && u.Scheme == "https")
                        .OrderBy(t => Math.Abs(((int?)t["height"] ?? 0) - 720)).FirstOrDefault();
                    string url = (string)file?["url"];
                    if (clips.Count >= 96) clips.Remove(clips.Keys.First());
                    clips[key] = (url, now + (url == null ? 45000 : 1200000));
                }
            }
            catch (Exception) { return; } // Artwork stays in place. A later visit can retry.
        }
        await dwell;
        if (ct.IsCancellationRequested || !clips.TryGetValue(id, out var entry) || entry.url == null) return;
        clip = entry.url;
        Redraw();
    }

    async Task Rest(JToken item, CancellationToken ct)
    {
        try
        {
            if (racing)
            {
                await Task.Delay(135, ct);
                racing = false;
                Redraw();
            }
            else await Task.Delay(160, ct);
            var id = Api.Id(item);
            var trailer = ShowClip(id, ct);
            if (!metadata.TryGetValue(id,out var info)) info = new JObject();
            // Either lookup can finish first. A cached score alone still needs a synopsis on the next visit.
            if (Page != Screen.Profiles && id.StartsWith("tt") && info["facts"] == null)
                _ = Ratings(item, info, ct);
            if (info.Count == 0 || (info.Count == 1 && info["facts"] != null))
            {
                try
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    timeout.CancelAfter(4000);
                    var meta = await api.Meta(item, timeout.Token);
                    ct.ThrowIfCancellationRequested();
                    foreach (string k in new[] { "description","genres","year","runtime","imdbRating","cast","director","logo","background","country" })
                        if (meta?[k] != null) info[k] = meta[k];
                    if (info.Count > 0) KeepDetails(id,info);
                }
                catch (Exception) { }
                ct.ThrowIfCancellationRequested();
            }
            await trailer;
            if (ct.IsCancellationRequested || Page != Screen.Profiles) return;
            await Task.Delay(clip == null ? 4500 : 45000, ct);
            EndPreview();
        }
        catch (OperationCanceledException) { }
    }

    void KeepDetails(string id, JObject info)
    {
        if (metadata.Count >= 400 && !metadata.ContainsKey(id)) metadata.Remove(metadata.Keys.First());
        metadata[id] = info;
        titlesDirty = true;
        Redraw();
    }

    async Task Ratings(JToken item, JObject info, CancellationToken ct)
    {
        try
        {
            var data = await api.Data($"title?id={Api.Id(item)}&type={item["type"]}", ct);
            if (ct.IsCancellationRequested) return;
            info["facts"] = data;
            KeepDetails(Api.Id(item),info);
        }
        catch (Exception) { }
    }
}
