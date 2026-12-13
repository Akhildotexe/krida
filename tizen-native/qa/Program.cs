using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using Newtonsoft.Json.Linq;
using Krida;

static void Check(bool ok, string name)
{
    if (!ok) throw new Exception("Failed " + name);
    Console.WriteLine("PASS " + name);
}

var session = JObject.Parse(File.ReadAllText(".qa/session.json"));
string Local(string key)
{
    var url = new Uri((string)session[key]);
    if (url.Host != "127.0.0.1" && url.Host != "localhost") throw new Exception("Only local QA allowed");
    return url.GetLeftPart(UriPartial.Authority);
}
var api = new Api(Local("convexUrl"), Local("url"), Local("siteUrl"));
Directory.CreateDirectory(".artifacts/native");
var decoder = new TestDecoder();
var app = new App(api, decoder) { ReportError = ex => throw new InvalidOperationException("Remote input", ex) };
await app.Load();
Snapshot("profiles");
var profiles = (JArray)await api.Call("profiles:list");
Check(profiles.Count == 4 && profiles.Count(p => p["sharedViewer"] != null) == 2, "four profiles");
var user = session["profiles"][0];
int selected = profiles.ToList().FindIndex(p => (string)p["name"] == (string)user["name"]);
for (int i = 0; i < selected; i++) await app.Key("Right");
await app.Key("OK");
foreach (char c in (string)user["password"]) await app.Key(c.ToString());
await app.Key("OK");
Check(api.Token != null && app.Device != null && app.Page == Screen.Browse, "password sign-in and device trust");
void Snapshot(string name)
{
    var scene = app.Draw();
    Check(scene.All(layer => layer.X >= 0 && layer.X + layer.W <= 1920 && layer.Y >= 0
        && (layer.Y + layer.H <= 1080 || layer.Y >= 920)), "bounds " + name);
    File.WriteAllText(".artifacts/native/" + name + ".json", JArray.FromObject(scene).ToString());
}
await app.CatalogReady;
Check(app.Shelves.Count > 2, "catalog rows");
if (app.Current.Name == "Continue watching") Snapshot("continue");
if (app.Current.Name == "Continue watching") await app.Key("Down");
await app.Key("Right");
await app.Key("Right");
var chosen = Api.Id(app.Selected);
await app.Key("Down");
await app.Key("Up");
Check(chosen == Api.Id(app.Selected) && app.Current.Column == 2, "remember focus");
Snapshot("discover");
var clock = Stopwatch.StartNew();
for (int i = 0; i < 200; i++)
{
    await app.Key(i % 2 == 0 ? "Right" : "Left");
    if (app.Draw().Count(l => l.Kind == "poster") > 12) throw new Exception("Unbounded shelf");
}
Console.WriteLine($"200 inputs and layouts on host in {clock.Elapsed.TotalMilliseconds:F1} ms");
await app.Key("Back");
await app.Key("Back");
await app.Key("Right");
await app.Key("OK");
Check(app.Page == Screen.Keyboard, "search remote");
Snapshot("keyboard");
foreach (var letter in "dune")
{
    int target = Array.IndexOf(app.Keys, letter.ToString());
    int start = Array.IndexOf(app.Keys, "Search");
    for (int row = start; row < target / 6; row++) await app.Key("Down");
    for (int col = 0; col < target % 6; col++) await app.Key("Right");
    await app.Key("OK");
    for (int col = 0; col < target % 6; col++) await app.Key("Left");
    for (int row = 0; row < target / 6; row++) await app.Key("Up");
}
Check(app.Draw().Any(x => x.Value == "dune"), "D-pad typing");
await app.Key("OK");
Check(app.Page == Screen.Browse && app.Shelves[0].Name.Contains("dune"), "search data");
Snapshot("search");
var match = app.Shelves[0].Items.TakeWhile(i => Api.Id(i) != "tt1160419").Count();
for (int i = 0; i < match; i++) await app.Key("Right");
Check(Api.Id(app.Selected) == "tt1160419", "Dune found");
await app.Key("OK");
Check(app.Page == Screen.Title, "details");
Snapshot("details");
await app.Key("Down");
await app.Key("OK");
Check(app.Page == Screen.Sources, "ranked files in UI");
Snapshot("sources");
await app.Key("OK");
Check(app.Page == Screen.Video, "remote plays source");
foreach (var key in new[] { "Down", "Down", "OK", "Down", "OK" }) await app.Key(key);
Check(decoder.Audio == 1, "remote audio menu");
foreach (var key in new[] { "Down", "Down", "Down", "OK", "Down", "OK" }) await app.Key(key);
Check(decoder.Subtitle == 0, "remote subtitles menu");
await decoder.Seek(11, true);
await app.Key("Right");
Check(decoder.Position == 21 && !decoder.Playing, "full-frame 11 to 21 second preview");
Snapshot("seek");
await app.Key("OK");
Check(decoder.Position == 21 && decoder.Playing, "confirmed preview resumes playback");
await app.Key("Back");
Check(app.Page == Screen.Title, "leave video");
await app.Key("Down");
await app.Key("Down");
bool added = app.Draw().Any(x => x.Value.Contains("Plan to watch"));
if (added) await app.Key("OK");
await app.Key("Back");
await app.Key("Left");
await app.Key("Right");
await app.Key("OK");
Check(app.Shelves.Any(s => s.Name == "Plan to watch" && s.Items.Any(i => Api.Id(i) == "tt1160419")), "library save and read");
Snapshot("library");
await app.Key("Home");
await app.Key("Down");
Check(app.Current.Name == "Continue watching", "newest progress shelf");
var show = Array.FindIndex(app.Current.Items, item => (string)item["name"] == "Yellowstone");
Check(show >= 0, "seeded series");
for (int i = 0; i < show; i++) await app.Key("Right");
await app.Key("OK");
Check(app.Page == Screen.Video, "series resume");
await app.Key("Back");
await app.Key("Down");
await app.Key("Down");
await app.Key("Down");
await app.Key("OK");
Check(app.Page == Screen.Episodes, "episode list");
for (int i = 0; i < 5; i++) await app.Key("Left");
await app.Key("Right");
Check(app.Draw().Any(l => l.Y == 207 && l.Value.Contains("S2 E1")), "season jump");
Snapshot("episodes");
await app.Key("OK");
Check(app.Page == Screen.Video, "play season 2");
await app.Key("Pause");
await app.Key("Right");
await app.Key("OK");
Check(!decoder.Playing, "seek while paused stays paused");
await decoder.Seek(5, true);
Check(app.Draw().Any(l => l.Value.Contains("Skip intro")), "intro prompt");
await app.Key("OK");
Check(decoder.Position == 12, "skip intro");
await decoder.Seek(52, true);
Check(app.Draw().Any(l => l.Value.Contains("Next episode")), "next episode prompt");
await app.Key("OK");
Check(app.Page == Screen.Video && decoder.Playing, "next episode plays");
await app.Key("Pause");
await app.Key("Back");
Check(app.Draw().Any(l => l.Value.Contains("S2 E2")), "next episode selection");
await app.Key("Back");
await app.Key("Home");
await app.Key("OK");
await app.Key("OK");
Check(app.Draw().Any(x => x.Value == "nigga"), "three taps");
await api.Write("profiles:setPin", new { pin = "2345" });
await app.Key("Right");
await app.Key("Right");
await app.Key("Right");
await app.Key("OK");
Check(app.Page == Screen.Profiles && api.Token == null, "sign out");
await app.Load();
await app.Key("OK");
Check(app.Keys.Contains("Password"), "pin enabled");
foreach (char c in "2345") await app.Key(c.ToString());
await app.Key("Play");
await app.CatalogReady;
Check(app.Page == Screen.Browse && api.Token != null, "trusted device PIN sign-in");
var movie = JObject.Parse(@"{'imdbId':'tt1160419','videoId':'tt1160419','type':'movie','name':'Dune','year':'2021'}");
await api.Write("progress:save", new { media = movie, position = 12, duration = 90, final = true });
var playback = new Playback(api, decoder);
var options = await api.Sources(movie, default);
Check(options["options"].Count() > 0, "ranked sources");
await playback.Start(movie, 1, null, default);
Check(playback.Mode == "Original file" && decoder.Position == 1, "original file and resume");
var time = playback.Time;
await time.Move(1, 0);
Check(time.Target == 11 && time.Position == 1 && decoder.Position == 11, "preview keeps origin");
await time.Finish(false);
Check(decoder.Position == 1 && time.Playing, "cancel restore");
await time.Move(1, 1000);
await time.Finish(true);
Check(decoder.Position == 11 && time.Playing, "commit exact target");
time.Duration = 5400;
var burst = Enumerable.Range(0, 19).Select(i => time.Move(1, 2000 + i*135)).ToArray();
Check(time.Target - time.Origin >= 600, "long seek acceleration");
double turn = time.Target;
await time.Move(-1, 4600);
Check(time.Target == turn - 10, "reversal precise");
await time.Finish(false);
await Task.WhenAll(burst);
Check(decoder.Position == 11, "no stale preview");
time.Duration = 90;
await playback.Save(true);
var saved = await api.Call("progress:forTitle", new { imdbId = "tt1160419" });
Check((double)saved[0]["position"] == 11, "progress read back");
await playback.Close();
var isolated = new Api(Local("convexUrl"), Local("url"), Local("siteUrl"));
var viewer = profiles.First(p => p["sharedViewer"] != null);
isolated.Token = (string)(await isolated.Write("profiles:signIn", new { profileId = viewer["_id"], password = "", deviceToken = app.Device }))["token"];
Check(isolated.Token != null && !(await isolated.Call("progress:forTitle", new { imdbId = "tt1160419" })).Any(), "shared viewer isolated");
await isolated.Write("profiles:signOut");

class TestDecoder : IDecoder, ITracks
{
    public double Position { get; private set; }
    public async Task<double> Open(string url, CancellationToken ct)
    {
        if (!new Uri(url).IsLoopback) throw new Exception("Local QA video only");
        using var http = new HttpClient();
        var bytes = await http.GetByteArrayAsync(url, ct);
        await File.WriteAllBytesAsync(".artifacts/native/play.mkv", bytes, ct);
        return double.Parse(await Command("ffprobe", "-v error -show_entries format=duration -of csv=p=0 .artifacts/native/play.mkv"));
    }

    static async Task<string> Command(string file, string args)
    {
        using var proc = Process.Start(new ProcessStartInfo(file,args) { RedirectStandardOutput = true });
        string result = await proc.StandardOutput.ReadToEndAsync();
        await proc.WaitForExitAsync();
        if (proc.ExitCode != 0) throw new Exception("Decoder failed");
        return result;
    }

    // Track lists stand in for the hardware track API. File seek tests use ffmpeg.
    public string Format => "QA video";
    public string Caption => null;
    public int Audio, Subtitle = -1;
    public string[] Languages(bool subtitle) => new[] { "English", "Japanese" };
    public int Selected(bool subtitle) => subtitle ? Subtitle : Audio;
    public void Select(bool subtitle, int index) { if (subtitle) Subtitle = index; else Audio = index; }
    public bool Playing;
    public void Play(bool play) { Playing = play; }
    public void Stop() { Playing = false; Position = 0; }
    public async Task Seek(double position, bool exact)
    {
        if (position < 90) await Command("ffmpeg", $"-v error -y -ss {position} -i .artifacts/native/play.mkv -frames:v 1 -vf scale=960:-2 .artifacts/native/frame-{position}.png");
        Position = position;
    }
}
