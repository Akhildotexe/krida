using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    JObject title, media;
    JToken[] episodes = Array.Empty<JToken>(), sources = Array.Empty<JToken>();
    JToken history;
    int action, episodeIndex, sourceIndex, transport;
    double resume;
    long controlsUntil, lastSave;
    bool saving, subtitle;
    string[] trackList;
    int track;
    string[] Transport => HasNext ? new[] { "Change source", "Audio", "Subtitles", "Next episode" }
        : new[] { "Change source", "Audio", "Subtitles" };
    string[] Actions => new[] { resume > 0 ? "Resume" : "Play", "Sources",
        saved.Contains(Api.Id(media)) ? "Remove from list" : "Plan to watch", "Episodes" };
    bool HasNext => episodeIndex + 1 < episodes.Length;
    Timeline Time => player.Time;

    async Task Details(bool play, CancellationToken ct)
    {
        var item = Selected;
        var imdbId = Api.Id(item);
        title = (JObject)item.DeepClone();
        var progress = api.Call("progress:forTitle", new { imdbId }, "query", ct);
        if ((string)item["type"] == "series")
        {
            var meta = await api.Meta(item, ct);
            ct.ThrowIfCancellationRequested();
            if (meta?["videos"] == null) throw new InvalidOperationException();
            title["videos"] = meta["videos"];
            title["description"] = meta["description"] ?? item["description"];
        }
        var read = await progress;
        ct.ThrowIfCancellationRequested();
        history = read;
        episodes = ArrayOf(title["videos"]).Where(v => (int?)v["season"] > 0 && v["episode"] != null &&
            v["id"] != null && (!DateTime.TryParse((string)v["released"], out var date) || date <= DateTime.UtcNow))
            .OrderBy(v => (int)v["season"]).ThenBy(v => (int)v["episode"]).ToArray();
        if ((string)item["type"] == "series" && episodes.Length == 0) { Notify("No released episodes"); return; }
        var last = history.First;
        var index = Array.FindIndex(episodes, ep => (string)ep["id"] == (string)last?["videoId"]);
        if (index >= 0 && (bool?)last?["finished"] == true) index++;
        ChooseEpisode(Bound(index, episodes.Length));
        action = 0;
        Page = Screen.Title;
        if (play) await Start(null, ct);
    }

    void ChooseEpisode(int index)
    {
        episodeIndex = index;
        media = Api.Media(title, episodes.Length == 0 ? null : episodes[index]);
        var row = history.FirstOrDefault(h => (string)h["videoId"] == (string)media["videoId"]);
        resume = (bool?)row?["finished"] == false ? (double)row["position"] : 0;
    }

    async Task SourceList(CancellationToken ct)
    {
        var ranked = await api.Sources(media, ct);
        ct.ThrowIfCancellationRequested();
        sources = ArrayOf(ranked["options"]).Where(s => (bool?)s["unavailable"] != true &&
            (bool?)s["uncached"] != true && (bool?)s["dvOnly"] != true && s["mismatch"] == null)
            .OrderByDescending(s => (int?)s["index"] == (int?)ranked["pick"]).ThenByDescending(s => (double?)s["score"]).ToArray();
        if (sources.Length == 0) { Notify("No compatible files available"); return; }
        sourceIndex = 0;
        Page = Screen.Sources;
    }

    async Task Start(JToken source, CancellationToken ct)
    {
        await player.Start(media, resume, source, ct);
        ct.ThrowIfCancellationRequested();
        Page = Screen.Video;
        transport = -1;
        trackList = null;
        lastSave = clock.ElapsedMilliseconds;
        controlsUntil = lastSave + 2400;
    }

    async Task ClosePlayer()
    {
        try { await player.Close(); } catch { Notify("Couldn’t close the room"); }
    }

    async Task Stop(CancellationToken ct, bool completed = false)
    {
        resume = completed ? 0 : Time.Position;
        if (Time.Playing && !Time.Active) Time.Toggle();
        try { await player.Save(true); } catch { Notify("Progress didn’t sync"); }
        await ClosePlayer();
        Page = Screen.Title;
        action = 0;
        await Refresh(ct);
    }

    async Task TitleKey(string key)
    {
        if (key == "Back")
        {
            Page = Page == Screen.Title ? Screen.Browse : Screen.Title;
            return;
        }
        var dir = key == "Up" ? -1 : key == "Down" ? 1 : key == "Forward" ? 7 : key == "Rewind" ? -7 : 0;
        bool select = key == "OK" || key == "Play";
        if (Page == Screen.Sources)
        {
            sourceIndex = Bound(sourceIndex + dir, sources.Length);
            if (select) await Run(ct => Start(sources[sourceIndex], ct));
            return;
        }
        if (Page == Screen.Episodes)
        {
            int next = Bound(episodeIndex + dir, episodes.Length);
            if (key == "Right" || key == "Left")
            {
                int season = (int)episodes[episodeIndex]["season"] + (key == "Right" ? 1 : -1);
                int match = Array.FindIndex(episodes, ep => (int)ep["season"] == season);
                if (match >= 0) next = match;
            }
            if (next != episodeIndex) ChooseEpisode(next);
            if (select) { Page = Screen.Title; action = 0; await Run(ct => Start(null, ct)); }
            return;
        }
        action = Bound(action + dir, episodes.Length == 0 ? 3 : 4);
        if (!select) return;
        if (key == "Play" || action == 0) await Run(ct => Start(null, ct));
        else if (action == 1) await Run(SourceList);
        else if (action == 3) Page = Screen.Episodes;
        else await Run(async ct => {
            var imdbId = Api.Id(media);
            var item = new JObject();
            foreach (var k in new[] { "imdbId", "type", "name", "poster", "year" })
                if (media[k] != null) item[k] = media[k];
            await api.Write("library:toggle", new { item, saved = !saved.Contains(imdbId) });
            await Refresh(ct);
        });
    }

    JToken Segment(string name)
    {
        var segment = player.Stream?[name];
        return segment is JObject && Time.Position >= (double)segment["start"] && Time.Position < (double)segment["end"] ? segment : null;
    }
    JToken Skip => Segment("intro") ?? Segment("recap");
    bool NextPrompt => HasNext && (Segment("outro") != null || Time.Duration > 0 && Time.Duration - Time.Position <= 20);
    public Task FinishVideo() => Page != Screen.Video || busy ? Task.CompletedTask : Run(async ct => {
        await Stop(ct, true);
        if (HasNext) { ChooseEpisode(episodeIndex + 1); await Start(null, ct); }
    });

    async Task Video(string key)
    {
        long now = clock.ElapsedMilliseconds;
        controlsUntil = now + 3200;
        if (Time.Committing) return;
        if (trackList != null)
        {
            if (key == "Up" || key == "Down") track = Bound(track + (key == "Up" ? -1 : 1), trackList.Length);
            if (key == "OK") player.Tracks.Select(subtitle, track - (subtitle ? 1 : 0));
            if (key == "Back" || key == "OK") { trackList = null; transport = -1; }
            return;
        }
        if (key == "Left" || key == "Right" || key == "Forward" || key == "Rewind")
        {
            transport = -1;
            var seek = Time.Move(key == "Left" || key == "Rewind" ? -1 : 1, now, key == "Forward" || key == "Rewind");
            Redraw();
            await seek;
        }
        else if (Time.Active)
        {
            if (key == "OK" || key == "Play" || key == "Back") await Time.Finish(key != "Back");
        }
        else if (key == "Back" && transport != -1) transport = -1;
        else if (key == "Back") await Run(ct => Stop(ct));
        else if (key == "Down") transport = Math.Min(Transport.Length - 1, transport + 1);
        else if (key == "Up") transport = Math.Max(-1, transport - 1);
        else if (key == "OK" && transport == 0) await Run(async ct => { await Stop(ct); await SourceList(ct); });
        else if (key == "OK" && (transport == 1 || transport == 2))
        {
            subtitle = transport == 2;
            var languages = player.Tracks?.Languages(subtitle);
            if (languages == null || languages.Length == 0) { Notify("No tracks available in this file"); return; }
            int index = player.Tracks.Selected(subtitle);
            trackList = subtitle ? new[] { "Off" }.Concat(languages).ToArray() : languages;
            track = Bound(index + (subtitle ? 1 : 0), trackList.Length);
        }
        else if (key == "OK" && (transport == 3 || NextPrompt)) await Run(async ct => {
            await Stop(ct); ChooseEpisode(episodeIndex + 1); await Start(null, ct);
        });
        else if (key == "OK" && Skip != null)
        {
            await Time.Jump((double)Skip["end"]);
        }
        else if (key == "OK" || key == "Play" || (key == "Pause" && Time.Playing) || (key == "Start" && !Time.Playing))
        {
            Time.Toggle();
            transport = -1;
            Redraw();
            if (!Time.Playing) await player.Save(true);
        }
    }

    public async Task Key(string key)
    {
        try
        {
            if (busy)
            {
                if (key == "Back" && Page != Screen.Video)
                {
                    Cancel();
                    if (player.Room != null) await ClosePlayer();
                }
                return;
            }
            if (key == "Start" && Page != Screen.Video) key = "Play";
            switch (Page)
            {
                case Screen.Profiles:
                    if (key == "Back") Exit();
                    if (key == "Left" || key == "Right") profile = Bound(profile + (key == "Right" ? 1 : -1), profiles.Count);
                    if (key != "OK") break;
                    if (profiles.Count == 0) await Run(ct => Load());
                    else if (profiles[profile]["sharedViewer"] == null) OpenKeyboard(true);
                    else if (Device == null) Notify("Sign in to a personal profile first");
                    else { entry = ""; pin = false; await Run(Login); }
                    break;
                case Screen.Keyboard: await Type(key); break;
                case Screen.Browse: await Browse(key); break;
                case Screen.Video: await Video(key); break;
                default: await TitleKey(key); break;
            }
        }
        catch (Exception ex)
        {
            ReportError(ex);
            Notify("That didn’t work. Try again.");
        }
        finally { Redraw(); }
    }

    public async Task Tick()
    {
        var now = clock.ElapsedMilliseconds;
        if (message != null && now > dismiss) { message = null; Redraw(); }
        if (Page != Screen.Video || busy || Time.Active) return;
        Redraw();
        if (saving || now - lastSave < 20000) return;
        lastSave = now;
        saving = true;
        try { await player.Save(false); } catch { Notify("Couldn’t sync progress"); }
        finally { saving = false; }
    }

    public Task Initialize() => Run(ct => Load());

    public async Task DecoderError()
    {
        if (Page != Screen.Video) return;
        await ClosePlayer();
        Page = Screen.Title;
        action = 1;
        Notify("This file stopped playing. Try another source.");
    }

    public async Task Suspend()
    {
        if (Page == Screen.Video && Time.Active) await Key("Back");
        if (Page == Screen.Video && Time.Playing) await Key("Pause");
    }
}
