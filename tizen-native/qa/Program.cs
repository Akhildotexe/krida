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
// The local provider maps its single shared MKV to this size, regardless of the source label.
app.Frames = _ => new Storyboard(api,1_200_000_000,decoder.DecodeSample);
app.Redraw = app.SyncPreview;
await app.Load();
await app.PicksReady;
await Task.Delay(850);
Snapshot("profiles");
var pairing = args.Contains("--pair");
app.QrDir = Path.GetFullPath(".artifacts/native");
var picked = app.Draw().First(l => l.Kind == "backdrop").Value;
app.EndPreview();
Check(app.Draw().First(l => l.Kind == "backdrop").Value != picked, "completed profile trailer advances to the next pick");
await app.Key("Down");
Check(app.Draw().Any(l => l.Key == "profile1" && l.W == 170), "vertical profiles");
await app.Key("Up");
var profiles = (JArray)await api.Call("profiles:list");
Check(profiles.All(p => app.Draw().Any(l => l.Kind == "center" && l.Value == ((string)p["name"])[..1].ToUpperInvariant())), "profile initials");
Check(profiles.Count == 4 && profiles.Count(p => p["sharedViewer"] != null) == 2, "four profiles");
var user = session["profiles"][0];
int selected = profiles.ToList().FindIndex(p => (string)p["name"] == (string)user["name"]);
for (int i = 0; i < selected; i++) await app.Key("Right");
await app.Key("OK");
if (pairing)
{
    await app.PairReady;
    var abandoned = app.Draw().Single(l => l.Kind == "frame");
    await app.Key("Back");
    Check(!File.Exists(abandoned.Value) && app.Page == Screen.Profiles, "Back discards pairing");
    await app.Key("OK");
    await app.PairReady;
    var qr = app.Draw().Single(l => l.Kind == "frame");
    Snapshot("pair");
    using var phone = Process.Start("node", "tizen-native/qa/phone.mjs");
    await phone.WaitForExitAsync();
    Check(phone.ExitCode == 0, "phone approval");
    for (int i = 0; i < 20 && api.Token == null; i++) { await app.Tick(); await Task.Delay(250); }
    Check(api.Token != null && app.Device != null && app.Page == Screen.Browse, "QR login issues TV session and trust");
    Check(!File.Exists(qr.Value), "QR removed after login");
    await app.CatalogReady;
    return;
}
foreach (char c in (string)user["password"]) await app.Key(c.ToString());
await app.Key("OK");
Check(api.Token != null && app.Device != null && app.Page == Screen.Browse, "password sign-in and device trust");
void Snapshot(string name)
{
    var scene = app.Draw().Where(l => l.Kind != "video").ToList();
    Check(scene.All(layer => layer.X >= 0 && layer.X + layer.W <= 1920 && layer.Y >= 0
        && (layer.Y + layer.H <= 1080 || layer.Y >= 920)), "bounds " + name);
    var snapshot = JArray.FromObject(scene);
    foreach (var layer in snapshot.Where(l => (string)l["Kind"] == "frame"))
    {
        var source = (string)layer["Value"];
        if (name == "pin")
        {
            var file = ".artifacts/native/pin-code.png";
            File.Copy(source,file,true);
            layer["Value"] = file;
        }
        else if (name == "seek") layer["Value"] = source.Replace(".png","-preview.png");
    }
    File.WriteAllText(".artifacts/native/" + name + ".json", snapshot.ToString());
}
await Task.WhenAll(app.CatalogReady,app.PersonalReady);
await Task.Delay(1100);
Snapshot("featured");
Check(app.Draw().Single(l => l.Value == "Home").X == 861 &&
    app.Draw().Single(l => l.Value == "Search").X < 861 && app.Draw().Single(l => l.Value == "Library").X > 861,
    "Search, Home, Library");
Check(app.Draw().Any(l => l.Kind=="backdrop" && l.W == 1728), "featured landing");
await app.Key("Down");
Check(app.Shelves.Count > 2, "catalog rows");
if (app.Current.Name == "Continue watching") Snapshot("continue");
if (app.Current.Name == "Continue watching") await app.Key("Down");
await app.Key("Right");
await app.Key("Right");
var chosen = Api.Id(app.Selected);
await app.Key("Down");
await app.Key("Up");
Check(chosen == Api.Id(app.Selected) && app.Current.Column == 2, "remember focus");
await Task.Delay(950);
Snapshot("discover");
Check(app.Draw().Any(l => l.Kind == "backdrop" && l.W*9 == l.H*16), "wide selection");
var clock = Stopwatch.StartNew();
for (int i = 0; i < 200; i++)
{
    await app.Key(i % 2 == 0 ? "Right" : "Left");
    if (app.Draw().Count(l => l.Kind == "poster") > 12) throw new Exception("Unbounded shelf");
}
Console.WriteLine($"200 inputs and layouts on host in {clock.Elapsed.TotalMilliseconds:F1} ms");
await app.Key("Back");
await app.Key("Back");
await app.Key("Up");
await app.Key("Left");
await app.Key("OK");
Check(app.Page == Screen.Keyboard, "search remote");
Snapshot("keyboard");
Check(app.Draw().Any(l => l.Value == "a" && l.Ink), "search starts on a");
foreach (var key in new[] { "OK","Up","OK","Right","OK" }) await app.Key(key);
Check(app.Draw().Any(l => l.Value == "a" && l.Y == 131), "wide Space and Backspace");
foreach (var key in new[] { "OK","Left","Down" }) await app.Key(key);
Check(app.Draw().Any(l => l.Value == "a" && l.Ink), "return from space to original column");
for (int i = 0; i < 6; i++) await app.Key("Down");
Check(app.Draw().Any(l => l.Value == "Comedy" && l.Ink), "Down reaches search suggestions");
for (int i = 0; i < 6; i++) await app.Key("Up");
foreach (var letter in "dune")
{
    int target = Array.IndexOf(app.Keys, letter.ToString());
    for (int row = 0; row < target / 6; row++) await app.Key("Down");
    for (int col = 0; col < target % 6; col++) await app.Key("Right");
    await app.Key("OK");
    for (int col = 0; col < target % 6; col++) await app.Key("Left");
    for (int row = 0; row < target / 6; row++) await app.Key("Up");
}
await app.SearchReady;
Check(app.Draw().Any(x => x.Value == "dune"), "D-pad typing");
for (int i = 0; i < 6; i++) await app.Key("Right");
Check(app.Page == Screen.Browse && app.Shelves[0].Name.Contains("dune"), "search data");
Snapshot("search");
Check(app.Draw().Any(l => l.Value == "res:Space"), "keyboard remains beside results");
if (app.Shelves[0].Items.Length > 8)
{
    await app.Key("Down"); await app.Key("Down");
    Check(app.Current.Column == 8, "independent search scroll");
    await app.Key("Up"); await app.Key("Up");
}
var match = app.Shelves[0].Items.TakeWhile(i => Api.Id(i) != "tt1160419").Count();
for (int i = 0; i < match; i++) await app.Key("Right");
Check(Api.Id(app.Selected) == "tt1160419", "Dune found");
await app.Key("OK");
Check(app.Page == Screen.Title, "details");
await app.PreviewReady;
Check(app.Draw().Count(l => l.Kind == "video") == 1, "one muted trailer source for Dune");
Snapshot("details");
await app.Key("Down");
await app.Key("OK");
Check(app.Page == Screen.Sources, "ranked files in UI");
Check(app.Draw().All(l => l.Kind != "video"),"trailer stops before playing a file");
Snapshot("sources");
await app.Key("OK");
Check(app.Page == Screen.Video, "remote plays source");
await decoder.Seek(21,true);
Snapshot("player");
await app.Key("Down");
await app.Key("OK");
Check(app.Page == Screen.Sources && !decoder.Playing, "source list pauses the movie");
await app.Key("Back");
Check(app.Page == Screen.Video && decoder.Position == 21 && decoder.Playing, "back from sources keeps the decoder and position");
await app.Key("Up");
await app.Key("Right");
await app.Key("OK");
Check(decoder.Position == 0, "restart from upper controls");
await decoder.Seek(19,true);
foreach (var key in new[] {"Down","OK","Down","OK"}) await app.Key(key);
Check(app.Page == Screen.Video && decoder.Playing && decoder.Position == 19, "another file keeps the position");
foreach (var key in new[] { "Down", "Right", "OK", "Down", "OK" }) await app.Key(key);
Check(decoder.Audio == 1, "remote audio menu");
foreach (var key in new[] { "Down", "Down", "Down", "OK", "Down", "OK" }) await app.Key(key);
Check(decoder.Subtitle == 0, "remote subtitles menu");
await decoder.Seek(11, true);
await app.Key("Right");
Check(decoder.Position == 21 && !decoder.Playing, "full-frame 11 to 21 second preview");
await app.SamplesReady;
Check(app.Draw().Where(l => l.Kind == "frame").Select(l => l.Value).Distinct().Count() == 5,"five neighboring frames");
Snapshot("seek");
var seekBurst = new[] {app.Key("Left"),app.Key("Right"),app.Key("Left"),app.Key("Right")};
await Task.WhenAll(seekBurst);
await app.SamplesReady;
Check(decoder.Position == 21 && app.Draw().Count(l => l.Kind == "frame") == 5, "rapid movement updates the filmstrip");
await app.Key("OK");
Check(decoder.Position == 21 && decoder.Playing, "confirmed preview resumes playback");
await app.Key("Back");
Check(app.Page == Screen.Title, "leave video");
await app.Key("Down");
await app.Key("Down");
bool added = app.Draw().Any(x => x.Value.Contains("Plan to watch"));
if (added) await app.Key("OK");
await app.Key("Back");
await app.Key("Back");
await app.Key("Back");
await app.Key("Right");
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
await app.Key("Left");
for (int i = 0; i < 5; i++) await app.Key("Up");
await app.Key("Down");
await app.Key("Right");
Check(app.Draw().Any(l => l.Value == "S2 E1") && app.Draw().Any(l => l.Key == "episode-focus"), "season jump");
Snapshot("episodes");
await app.Key("OK");
Check(app.Page == Screen.Video, "play season 2");
await app.Key("Pause");
double origin = decoder.Position;
await app.Key("Right");
await app.Key("Back");
Check(!decoder.Playing && decoder.Position == origin,"cancel while paused stays paused");
await app.Key("Right");
await app.Key("OK");
Check(decoder.Playing && decoder.Position == origin+10, "OK while paused plays from frame");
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
await app.Key("Left");
await app.Key("Left");
await app.Key("OK");
Check(app.Page == Screen.Profiles && api.Token == null, "sign out");
await app.Load();
await app.Key("OK");
Check(app.Keys.Contains("Password"), "pin enabled");
await app.PairReady;
Check(app.Draw().Any(l => l.Kind == "frame"), "phone approval is available with the PIN pad");
Snapshot("pin");
foreach (char c in "0000") await app.Key(c.ToString());
Check(app.Page == Screen.Keyboard && api.Token == null, "wrong PIN stays locked");
foreach (char c in "2345") await app.Key(c.ToString());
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
    int number;
    public async Task<string> DecodeSample(byte[] mkv,int width,int height)
    {
        if (width <= 0 || height <= 0) throw new Exception("Missing video dimensions");
        var path = $".artifacts/native/decoded-{++number}";
        await File.WriteAllBytesAsync(path+".mkv",mkv);
        await Command("ffmpeg", $"-v error -y -i {path}.mkv -frames:v 1 -vf scale=384:216 {path}.png");
        // Keep a separate copy of the scene's image after the player clears its thumbnail cache.
        File.Copy(path+".png",path+"-preview.png",true);
        return path+".png";
    }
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
