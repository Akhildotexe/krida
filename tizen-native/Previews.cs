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
    public Task PersonalReady { get; private set; } = Task.CompletedTask;
    string PickerId => profiles.Count == 0 ? null : (string)profiles[profile]["_id"];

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

    async Task Personal(string id, CancellationToken ct)
    {
        try
        {
            var data = await api.Call("recs:rows", null, "query", ct);
            if (ct.IsCancellationRequested || PickerId != id) return;
            var shelves = ArrayOf(data["rows"]).Select(r => new Shelf((string)r["title"], ArrayOf(r["items"])))
                .Where(s => s.Items.Length > 0).ToArray();
            if (shelves.Length == 0) return;
            var keep = tabs[0].ElementAtOrDefault(rows[0]);
            tabs[0].InsertRange(tabs[0].FirstOrDefault()?.Name == "Continue watching" ? 1 : 0, shelves);
            if (keep != null && !featured) rows[0] = tabs[0].IndexOf(keep);
            Redraw();
            // The signed-out picker may display public recommendations, never a history row or a reason.
            var cards = shelves.SelectMany(s => s.Items).Where(i => Api.Id(i).StartsWith("tt"))
                .GroupBy(Api.Id).Select(g => g.First()).Take(8)
                .Select(i => (JToken)new JObject { ["id"] = Api.Id(i), ["type"] = i["type"], ["name"] = i["name"] }).ToArray();
            picks[id] = cards;
            Remember("picks-" + id, new JArray(cards).ToString(Formatting.None));
        }
        catch (Exception) { /* Public shelves remain available. */ }
    }

    JToken PreviewItem => suspended || busy ? null : Page == Screen.Profiles ? PickerItem :
        Page == Screen.Title ? title : Page == Screen.Browse && tab != 1 && !top ? Selected : null;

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
        if (Page == Screen.Keyboard && signing) StartPairing();
        Redraw();
    }
    public void EndPreview()
    {
        if (Page == Screen.Profiles) { reel++; previewKey = null; }
        clip = null;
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
            var dwell = Task.Delay(1100,ct);
            var id = Api.Id(item);
            if (!metadata.ContainsKey(id))
            {
                var info = new JObject();
                try
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    timeout.CancelAfter(4000);
                    var meta = await api.Meta(item, timeout.Token);
                    foreach (string k in new[] { "description","genres","year","runtime","imdbRating","cast","director","logo","background","country" })
                        if (meta?[k] != null) info[k] = meta[k];
                }
                catch (Exception) { }
                ct.ThrowIfCancellationRequested();
                if (metadata.Count >= 80) metadata.Remove(metadata.Keys.First());
                metadata[id] = info;
                Redraw();
            }
            if (Page != Screen.Profiles && id.StartsWith("tt") && metadata[id]["facts"] == null)
                _ = Ratings(item, metadata[id], ct);
            await dwell;
            ct.ThrowIfCancellationRequested();
            if (id.StartsWith("tt"))
            {
                try
                {
                    var data = await api.Data("trailers?ids=" + Uri.EscapeDataString(id), ct, false);
                    var file = ArrayOf(data.FirstOrDefault(t => (string)t["id"] == id)?["files"])
                        .OrderBy(t => Math.Abs((int)t["height"] - 720)).FirstOrDefault();
                    ct.ThrowIfCancellationRequested();
                    if (Uri.TryCreate((string)file?["url"], UriKind.Absolute, out var url) && url.Scheme == "https")
                    {
                        clip = url.AbsoluteUri;
                        Redraw();
                    }
                }
                catch (Exception) { }
            }
            if (ct.IsCancellationRequested || Page != Screen.Profiles) return;
            await Task.Delay(clip == null ? 4500 : 45000, ct);
            EndPreview();
        }
        catch (OperationCanceledException) { }
    }

    async Task Ratings(JToken item, JObject info, CancellationToken ct)
    {
        try
        {
            var data = await api.Data($"title?id={Api.Id(item)}&type={item["type"]}", ct);
            if (ct.IsCancellationRequested) return;
            info["facts"] = data;
            Redraw();
        }
        catch (Exception) { }
    }
}
