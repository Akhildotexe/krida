using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

// Coordinates are in a 1920x1080 design space, scaled once by the window adapter.
readonly struct Layer
{
    public readonly string Kind, Value;
    public readonly int X, Y, W, H, Size;
    public readonly float Alpha;
    public bool Equals(Layer other) => Kind == other.Kind && Value == other.Value && X == other.X && Y == other.Y &&
        W == other.W && H == other.H && Size == other.Size && Alpha == other.Alpha;

    public Layer(string kind, string value, int x, int y, int w, int h, int size, float alpha)
    {
        Kind = kind; Value = value; X = x; Y = y; W = w; H = h; Size = size; Alpha = alpha;
    }
}

sealed partial class App
{
    readonly List<Layer> layers = new List<Layer>(80);
    void Text(string text, int x, int y, int w, int size, float alpha = 1) =>
        layers.Add(new Layer("label", text ?? "", x, y, w, size * 3 / 2, size, alpha));
    void Center(string text, int x, int y, int w, int size, float alpha = 1) =>
        layers.Add(new Layer("center", text, x, y, w, size * 3 / 2, size, alpha));
    void Box(int x, int y, int w, int h, float alpha = 1, bool light = false) =>
        layers.Add(new Layer("box", light ? "white" : "black", x, y, w, h, 0, alpha));
    void Art(JToken item, int x, int y, int w, int h, float opacity)
    {
        var url = (string)item["poster"];
        if (url?.StartsWith("https://", StringComparison.Ordinal) != true) url = "";
        Box(x, y, w, h, .095f, true);
        Text(url == "" ? (string)item["name"] : "", x + 14, y + h / 2 - 22, w - 28, 26, opacity);
        layers.Add(new Layer("poster", url, x, y, w, h, 0, opacity));
    }
    static string Stamp(double seconds)
    {
        var t = TimeSpan.FromSeconds(Math.Max(0, seconds));
        return (t.Hours > 0 ? t.Hours + ":" : "") + $"{t.Minutes:00}:{t.Seconds:00}";
    }
    static string Join(params string[] bits) => string.Join("    ·    ", bits.Where(s => !string.IsNullOrWhiteSpace(s)));
    static string Episode(JToken m) => m["episode"] == null ? null : $"S{m["season"]} E{m["episode"]}";
    static string Tags(JToken s, string key) => string.Join(" ", ArrayOf(s[key]).Select(v => (string)v).Take(3));

    public List<Layer> Draw()
    {
        layers.Clear();
        if (Page != Screen.Video) Box(0, 0, 1920, 1080);
        switch (Page)
        {
            case Screen.Profiles:
                Text("krida", 96, 56, 300, 46);
                Center("Who’s watching?", 360, 238, 1200, 74);
                for (int i = 0; i < profiles.Count; i++)
                {
                    int x = 960 + (2 * i - profiles.Count) * 201;
                    bool active = i == profile;
                    string name = (string)profiles[i]["name"];
                    Center(name.Substring(0,1).ToUpperInvariant(), x, active ? 416 : 441, 402, active ? 145 : 110, active ? 1 : .36f);
                    Center(name, x + 21, 670, 360, 42, active ? 1 : .53f);
                }
                if (profiles.Count == 0) Text("Press OK to load profiles", 705, 550, 650, 36);
                break;
            case Screen.Keyboard:
                Text(signing ? (pin ? "Enter PIN" : "Enter password") : "Search", 150, 85, 1500, 60);
                string value = signing ? new string('•', entry.Length) : entry;
                Text(value.Length == 0 ? (signing ? (string)profiles[profile]["name"] : "Movies, shows and anime") : value.Substring(Math.Max(0, value.Length - 54)),
                    155, 210, 1600, 44, value.Length == 0 ? .55f : 1);
                var keys = Keys;
                int cols = pin ? 3 : 6;
                for (int i = 0; i < keys.Length; i++)
                {
                    var x = (pin ? 540 : 163) + (i % cols) * (pin ? 300 : 275);
                    var y = pin ? 355 + i / cols * 105 : 315 + i / cols * 99;
                    Box(x, y, 211, 85, i == keyIndex ? .22f : 0, true);
                    Center(keys[i], x, y + 12, 211, keys[i].Length == 1 ? 42 : 34, i == keyIndex ? 1 : .7f);
                }
                break;
            case Screen.Browse: DrawHome(); break;
            case Screen.Video: DrawVideo(); break;
            default: DrawTitle(); break;
        }
        if (busy || message != null)
        {
            Box(0, 946, 1920, 134, .96f);
            Text(message ?? (player.Room != null ? "Opening video…" : "Loading…"), 96, 968, 1750, 34);
        }
        return layers;
    }

    void DrawHome()
    {
        Text("krida", 94, 36, 300, 49);
        for (int i = 0; i < names.Length; i++)
        {
            int x = i == 3 ? 1590 : 580 + i * 263;
            bool active = (top ? nav : tab) == i;
            Text(i == 3 ? (string)profiles[profile]["name"] : names[i], x, 51, 240, 37, active ? 1 : .54f);
            Box(x, 113, 55, 5, active && top ? 1 : 0, true);
        }
        if (Current == null)
        {
            Text(busy || (tab == 0 && !CatalogReady.IsCompleted) ? "Loading your titles…" : tab == 2 ? "Your library is empty" : "No titles yet", 96, 440, 1550, 50);
            return;
        }
        Text(Current.Name, 96, 159, 1400, 41, .9f);
        Text($"{Current.Column+1} / {Current.Items.Length}", 1630, 173, 200, 29, .6f);
        for (int r = Row; r <= Row + 1 && r < Shelves.Count; r++)
        {
            var shelf = Shelves[r];
            bool first = r == Row;
            if (!first) Text(shelf.Name, 96, 850, 1550, 37, .83f);
            var start = shelf.Column / 6 * 6;
            for (int i = start; i < Math.Min(start + 6, shelf.Items.Length); i++)
            {
                bool active = !top && first && i == shelf.Column;
                int w = active ? 282 : 256;
                Art(shelf.Items[i], 109 + 291 * (i-start) - (active ? 13 : 0), first ? (active ? 245 : 265) : 926,
                    w, w * 3 / 2, active || top ? 1 : first ? .56f : .45f);
            }
        }
        var item = Selected;
        resumes.TryGetValue(Api.Id(item), out var p);
        string status = (string)item["note"];
        if (p != null && (bool?)p["finished"] != true)
            status = Math.Max(1, (int)Math.Ceiling(((double)p["duration"] - (double)p["position"]) / 60)) + " min left";
        bool resumeCard = Current.Name == "Continue watching";
        Box(96 + 291 * (Current.Column % 6) + 105, 677, 72, 5, top ? 0 : 1, true);
        Text((string)item["name"], 96, 683, 1690, 57);
        Text(Join((string)item["year"], Episode(p?["media"] ?? item) ?? ((string)item["type"] == "movie" ? "Movie" : "Series"), status,
            resumeCard ? ((bool?)p?["finished"] == true ? "OK   Next episode" : "OK   Resume") : "OK   Details", "▶   Play"), 99, 771, 1710, 31, .78f);
    }

    void DrawTitle()
    {
        Art(media, 100, 145, 475, 712, 1);
        Text((string)media["name"], 655, 99, 1145, 60);
        Text(Join((string)media["year"], Episode(media), (string)media["episodeTitle"], resume > 0 ? "Resume at " + Stamp(resume) : null),
            660, 207, 1150, 32, .7f);
        if (Page == Screen.Title)
        {
            var desc = (string)(title["description"] ?? title["overview"]);
            for (int i = 0; i < 3 && !string.IsNullOrEmpty(desc); i++)
            {
                int n = desc.Length > 64 ? desc.LastIndexOf(' ', 64) : desc.Length;
                if (n < 1) n = Math.Min(64, desc.Length);
                Text(desc.Substring(0,n) + (i == 2 && n < desc.Length ? "…" : ""), 660, 308 + 47*i, 1140, 31, .82f);
                desc = desc.Substring(n).TrimStart();
            }
            var actions = Actions;
            for (int i = 0; i < (episodes.Length == 0 ? 3 : 4); i++)
                Text((action == i ? "▶   " : "      ") + actions[i], 655, 523 + i * 104, 1120, action == i ? 49 : 40, action == i ? 1 : .56f);
            return;
        }
        bool files = Page == Screen.Sources;
        var list = files ? sources : episodes;
        int index = files ? sourceIndex : episodeIndex;
        Text(files ? "Change source" : "Episodes     ‹  Change season  ›", 660, 282, 950, 37);
        Text($"{index + 1} / {list.Length}", 1620, 287, 200, 29, .65f);
        int start = Math.Max(0, Math.Min(index - 2, list.Length - 6));
        for (int i = start; i < Math.Min(start + 6, list.Length); i++)
        {
            int y = 362 + (i - start) * 108;
            var s = list[i];
            var main = files ? Join((string)s["resolution"], (string)s["quality"], (string)s["codec"], Tags(s,"hdr"))
                : Join(Episode(s), (string)(s["title"] ?? s["name"]));
            var note = files ? Join(Tags(s,"audio"), Tags(s,"channels"), Tags(s,"languages"),
                s["size"] != null ? $"{(double)s["size"] / 1e9:0.0} GB" : null, (string)s["group"]) : (string)s["overview"];
            if (i == index) Box(636, y - 5, 1180, 102, .145f, true);
            Text(string.IsNullOrEmpty(main) ? "Source " + (i+1) : main, 663, y, 1118, 35, i == index ? 1 : .64f);
            Text(note, 663, y + 52, 1118, 26, .63f);
        }
    }

    void DrawVideo()
    {
        if (trackList != null)
        {
            Box(1040, 0, 880, 1080, .95f);
            Text(subtitle ? "Subtitles" : "Audio", 1140, 86, 700, 56);
            int start = Math.Max(0, Math.Min(track - 3, trackList.Length - 8));
            for (int i = start; i < Math.Min(start + 8, trackList.Length); i++)
                Text((i == track ? "▶   " : "      ") + trackList[i], 1140, 230 + 96*(i-start), 670, 41, i == track ? 1 : .55f);
            return;
        }
        var position = Time.Position;
        bool scrub = Time.Active;
        var prompt = scrub ? null : NextPrompt ? "Next episode" : Skip != null ? "Skip " + (Segment("intro") != null ? "intro" : "recap") : null;
        bool hidden = !scrub && transport < 0 && Time.Playing && clock.ElapsedMilliseconds > controlsUntil;
        var caption = player.Tracks?.Caption;
        if (!scrub && !string.IsNullOrWhiteSpace(caption))
        {
            int y = hidden && prompt == null ? 832 : 620;
            Box(190, y, 1540, 138, .75f);
            layers.Add(new Layer("caption", caption, 210, y, 1500, 138, 46, 1));
        }
        if (hidden)
        {
            if (prompt != null) { Box(1370, 867, 449, 105, .85f); Text("OK   " + prompt, 1402, 888, 404, 36); }
            return;
        }
        Box(0, 775, 1920, 305, .87f);
        double pos = scrub ? Time.Target : position;
        int Offset(double v) => (int)(1720 * Math.Min(1, v / Math.Max(1, Time.Duration)));
        string jump = (pos < position ? "−" : "+") + Stamp(Math.Abs(pos - position));
        Text(scrub ? Stamp(pos) + "     " + jump : (string)media["name"], 100, 795, 1140, 48);
        if (!scrub) Text(player.Tracks?.Format, 1298, 850, 530, 24, .76f);
        Text(scrub ? "OK  Confirm     Back  Cancel" : player.Mode, 1298, 807, 527, 32, .87f);
        Box(100, 889, 1720, 7, .37f, true);
        Box(100, 889, Offset(pos), 7, 1, true);
        if (scrub) Box(98 + Offset(position), 876, 4, 33, .7f, true);
        Box(93 + Offset(pos), 879, 14, 27, 1, true);
        Text(scrub ? "From " + Stamp(position) : Stamp(pos) + "   /   " + Stamp(Time.Duration), 100, 931, 470, 34);
        if (scrub) { Text(Stamp(Time.Duration), 1630, 931, 192, 34, .8f); return; }
        var main = prompt ?? (Time.Playing ? "Pause" : "Play");
        Text("OK   " + (transport >= 0 ? Transport[transport] : main),
            680, 925, 595, 40);
        Text(transport < 0 ? "↓   Sources" : transport+1 < Transport.Length ? "↓   " + Transport[transport+1] : "↑   Back", 1440, 933, 390, 32, .8f);
    }
}
