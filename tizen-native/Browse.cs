using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

enum Screen { Profiles, Keyboard, Browse, Title, Episodes, Sources, Video }

sealed class Shelf
{
    public string Name;
    public JToken[] Items;
    public int Column;
    public Shelf(string name, IEnumerable<JToken> items)
    {
        Name = name;
        Items = items.Where(x => Api.Id(x) != null && x["name"] != null).ToArray();
    }
}

sealed partial class App
{
    readonly Api api;
    readonly Playback player;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly List<Shelf>[] tabs = { new List<Shelf>(), new List<Shelf>(), new List<Shelf>() };
    readonly int[] rows = new int[3];
    readonly HashSet<string> saved = new HashSet<string>();
    readonly Dictionary<string,JToken> resumes = new Dictionary<string,JToken>();
    readonly string[] names = { "Home", "Search", "Library", "Profiles" };
    CancellationTokenSource request = new CancellationTokenSource();
    CancellationTokenSource catalogs;
    public Task CatalogReady { get; private set; } = Task.CompletedTask;
    JArray profiles = new JArray();
    int profile, tab, nav, keyIndex, keyboard;
    bool top, signing, pin, busy;
    string entry = "", message, query = "";
    long dismiss, lastHome = -2000;
    int presses;
    public string Device;
    public Action<string> Trust = _ => {};
    public Action Redraw = () => {};
    public Action Exit = () => {};
    public Action<Exception> ReportError = ex => {};
    public Screen Page { get; private set; }
    public List<Shelf> Shelves => tabs[tab];
    int Row { get => rows[tab]; set => rows[tab] = value; }
    public Shelf Current => Shelves.Count == 0 ? null : Shelves[Row];
    public JToken Selected => Current?.Items[Current.Column];
    public App(Api api, IDecoder decoder)
    {
        this.api = api;
        player = new Playback(api, decoder);
    }

    void Notify(string text) { message = text; dismiss = clock.ElapsedMilliseconds + 2600; Redraw(); }
    static int Bound(int n, int count) => Math.Max(0, Math.Min(count - 1, n));
    static IEnumerable<JToken> ArrayOf(JToken data) => data as JArray ?? new JArray();

    public async Task Load()
    {
        Page = Screen.Profiles;
        profiles = (JArray)await api.Call("profiles:list");
        profile = Bound(profile, profiles.Count);
        Redraw();
    }

    void Cancel()
    {
        request.Cancel();
        request.Dispose();
        request = new CancellationTokenSource();
        busy = false;
    }

    async Task Run(Func<CancellationToken,Task> task)
    {
        Cancel();
        var ct = request.Token;
        busy = true;
        Redraw();
        try { await task(ct); }
        catch (Exception) when (ct.IsCancellationRequested) {}
        catch (Exception ex)
        {
            ReportError(ex);
            if (player.Room != null) await ClosePlayer();
            Notify("Couldn’t load this. Press OK to retry.");

        }
        finally { if (!ct.IsCancellationRequested) { busy = false; Redraw(); } }
    }

    void OpenKeyboard(bool auth)
    {
        signing = auth;
        pin = auth && Device != null && (bool?)profiles[profile]["hasPin"] == true;
        Page = Screen.Keyboard;
        entry = auth ? "" : query;
        keyboard = keyIndex = 0;
    }

    public string[] Keys
    {
        get
        {
            if (pin) return new[] { "1","2","3","4","5","6","7","8","9","0","Delete","Password","Sign in" };
            var letters = keyboard == 2 ? "!@#$%^&*()_+-=[]{};':\",.<>/?\\|~\u0060" : "abcdefghijklmnopqrstuvwxyz0123456789";
            if (keyboard == 1) letters = letters.ToUpperInvariant();
            return new[] { signing ? "Sign in" : "Search", "Space", "Delete", "Clear", keyboard == 0 ? "ABC" : "abc", "#+=" }
                .Concat(letters.Select(c => c.ToString())).ToArray();
        }
    }

    async Task Type(string key)
    {
        var keys = Keys;
        var width = pin ? 3 : 6;
        if (key == "Back")
        {
            entry = "";
            Page = signing ? Screen.Profiles : Screen.Browse;
            top = !signing && Current == null;
            return;
        }
        if (key == "Left" || key == "Right" || key == "Up" || key == "Down")
        {
            var delta = key == "Up" ? -width : key == "Down" ? width : key == "Left" ? -1 : 1;
            keyIndex = Bound(keyIndex + delta, keys.Length);
            return;
        }
        var value = key == "OK" ? keys[keyIndex] : key;
        if (value == "Search" || value == "Sign in" || value == "Play")
        {
            if (signing) await Run(Login);
            else if (entry.Trim().Length > 0) await Run(Search);
        }
        else if (value == "Password") { pin = false; entry = ""; keyIndex = 0; }
        else if (value == "Clear") entry = "";
        else if (value == "Delete") { if (entry.Length > 0) entry = entry.Substring(0, entry.Length - 1); }
        else if (value == "ABC" || value == "abc" || value == "#+=") keyboard = value == "ABC" ? 1 : value == "abc" ? 0 : 2;
        else if (entry.Length < 128 && (value == "Space" || value.Length == 1)) entry += value == "Space" ? " " : value;
    }

    async Task Login(CancellationToken ct)
    {
        var profileId = (string)profiles[profile]["_id"];
        var user = pin
            ? await api.Write("profiles:signInWithPin", new { profileId, pin = entry, deviceToken = Device })
            : await api.Write("profiles:signIn", new { profileId, password = entry, deviceToken = Device });
        ct.ThrowIfCancellationRequested();
        entry = "";
        if ((bool?)user["ok"] != true) { Notify(pin ? "Check your PIN or use Password" : "Check your password"); return; }
        api.Token = (string)user["token"];
        if ((string)user["deviceToken"] != null) { Device = (string)user["deviceToken"]; Trust(Device); }
        pin = false;
        Page = Screen.Browse;
        tab = nav = 0;
        top = false;
        catalogs = new CancellationTokenSource();
        var data = api.Catalog("rows", catalogs.Token);
        try { await Refresh(ct); }
        finally { CatalogReady = AppendCatalog(data, catalogs.Token); }
    }

    // Keep Continue watching and the navigation responsive while discovery art is loading.
    async Task AppendCatalog(Task<JObject> pending, CancellationToken ct)
    {
        try
        {
            var data = await pending;
            if (ct.IsCancellationRequested) return;
            foreach (var row in ArrayOf(data["rows"])) Add(0, (string)row["title"], row["items"]);
            Redraw();
        }
        catch (Exception) when (ct.IsCancellationRequested) {}
        catch (Exception) { Notify("Discover is offline. Your Library is still available."); }
    }

    void Add(int index, string name, JToken items)
    {
        var shelf = new Shelf(name, ArrayOf(items));
        if (shelf.Items.Length > 0) tabs[index].Add(shelf);
    }

    async Task Refresh(CancellationToken ct)
    {
        var progress = api.Call("progress:continueWatching", null, "query", ct);
        var library = api.Call("library:overview", new { separateStatuses = true }, "query", ct);
        await Task.WhenAll(progress, library);
        ct.ThrowIfCancellationRequested();
        var old = tabs.SelectMany(t => t).GroupBy(s => s.Name).ToDictionary(g => g.Key, g => g.First().Column);
        var current = Current?.Name;
        resumes.Clear();
        foreach (var p in progress.Result) resumes[Api.Id(p["media"])] = p;
        tabs[0].RemoveAll(s => s.Name == "Continue watching");
        if (resumes.Count > 0)
            tabs[0].Insert(0, new Shelf("Continue watching", progress.Result.Select(p => p["media"])));
        var lib = library.Result;
        saved.Clear();
        foreach (var m in ArrayOf(lib["list"])) saved.Add(Api.Id(m));
        tabs[2].Clear();
        Add(2, "Plan to watch", lib["list"]);
        Add(2, "Watching", lib["watching"]);
        Add(2, "Rewatching", lib["rewatching"]);
        Add(2, "Watched", lib["watched"]);
        Add(2, "On hold", lib["hold"]);
        Add(2, "Dropped", lib["dropped"]);
        foreach (var s in tabs.SelectMany(t => t))
            if (old.TryGetValue(s.Name, out int column)) s.Column = Bound(column, s.Items.Length);
        for (int i = 0; i < tabs.Length; i++) rows[i] = Bound(rows[i], tabs[i].Count);
        var index = Shelves.FindIndex(s => s.Name == current);
        if (index >= 0) Row = index;
    }

    async Task Search(CancellationToken ct)
    {
        var text = entry.Trim();
        var data = await api.Catalog("search?q=" + Uri.EscapeDataString(text), ct);
        ct.ThrowIfCancellationRequested();
        query = text;
        tabs[1].Clear();
        Add(1, "Results for “" + query + "”", data["results"]);
        Add(1, "Anime", data["anime"]);
        if (data["genre"] is JObject genre) Add(1, (string)genre["title"], genre["results"]);
        if (tabs[1].Count == 0) { Notify("No matches. Try another title."); return; }
        tab = nav = 1;
        Row = 0;
        top = false;
        Page = Screen.Browse;
    }

    async Task Browse(string key)
    {
        if (key == "Home" || (top && nav == 0 && key == "OK"))
        {
            var now = clock.ElapsedMilliseconds;
            presses = now - lastHome <= 650 ? presses + 1 : 1;
            lastHome = now;
            if (presses == 3) { presses = 0; Notify("nigga"); }
            tab = nav = 0; Row = 0;
            top = true;
            return;
        }
        presses = 0;
        if (top)
        {
            if (key == "Back") { if (nav == 0) Exit(); else nav = 0; }
            if (key == "Right" || key == "Left") nav = Bound(nav + (key == "Right" ? 1 : -1), names.Length);
            if (key != "OK" && key != "Down") return;
            if (nav == 3)
            {
                if (key != "OK") return;
                Cancel();
                catalogs?.Cancel();
                catalogs?.Dispose();
                var signOut = api.Write("profiles:signOut");
                api.Token = null;
                media = title = null;
                sources = episodes = Array.Empty<JToken>();
                history = null;
                foreach (var t in tabs) t.Clear();
                Array.Clear(rows, 0, rows.Length);
                saved.Clear(); resumes.Clear(); query = "";
                Page = Screen.Profiles;
                await signOut;
            }
            else if (nav == 1 && (key == "OK" || tabs[1].Count == 0)) OpenKeyboard(false);
            else { tab = nav; top = Current == null; }
            return;
        }
        if (Current == null) { top = true; nav = key == "Right" ? 1 : tab; return; }
        var shelf = Current;
        switch (key)
        {
            case "Left": if (shelf.Column == 0) top = true; else shelf.Column--; break;
            case "Right": shelf.Column = Bound(shelf.Column + 1, shelf.Items.Length); break;
            case "Forward": shelf.Column = Bound(shelf.Column + 6, shelf.Items.Length); break;
            case "Rewind": shelf.Column = Bound(shelf.Column - 6, shelf.Items.Length); break;
            case "Up": if (Row == 0) top = true; else Row--; break;
            case "Down": Row = Bound(Row + 1, Shelves.Count); break;
            case "Back": if (shelf.Column != 0) shelf.Column = 0; else top = true; break;
            case "OK": case "Play": await Run(ct => Details(key == "Play" || shelf.Name == "Continue watching", ct)); break;
        }
    }
}
