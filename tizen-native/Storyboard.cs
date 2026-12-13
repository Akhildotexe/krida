using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

interface IFrames
{
    Task<string> ReadFrame(double at, CancellationToken ct);
    /// Why no frames can be shown for this file, once that is known.
    string Unsupported { get; }
    /// The picture's width over its height, or 0 until the file's index has said.
    double Shape { get; }
    /// Fetches what every picture needs first, so the first press on the timeline doesn't wait for it.
    Task Warm();
}

// The timeline's pictures. /api/frames says where a file's keyframes are and /api/frame?jpeg returns one as a
// small JPEG, decoded on the server. The TV only shows pictures, so its one video decoder stays with the film.
// Frames are kept on disk: scrubbing back over the same stretch, tonight or next week, costs nothing.
sealed class Storyboard : IFrames
{
    readonly Api api;
    readonly long size;
    readonly string dir;
    readonly Dictionary<int,Task<string>> reads = new Dictionary<int,Task<string>>();
    Task<JToken> index;
    public string Unsupported { get; private set; }
    public double Shape { get; private set; }

    async Task<JToken> Index()
    {
        var found = await api.Data("frames?size="+size,default);
        if (found is JObject && (double?)found["width"] > 0 && (double?)found["height"] > 0)
            Shape = (double)found["width"]/(double)found["height"];
        return found;
    }

    public async Task Warm()
    {
        if (size <= 0) return;
        var asked = index ??= Index();
        // A failure here is not the film's answer: the first press on the timeline asks again.
        try { await asked; } catch (Exception) { if (index == asked) index = null; }
    }

    public Storyboard(Api api, long size, string dir)
    {
        this.api = api; this.size = size; this.dir = dir;
        Directory.CreateDirectory(dir);
        // Keep the newest few hundred frames, whatever films they're from.
        var old = new DirectoryInfo(dir).GetFiles().OrderByDescending(f => f.LastWriteTimeUtc).Skip(600);
        foreach (var f in old) { try { f.Delete(); } catch (Exception) { } }
    }

    public async Task<string> ReadFrame(double at, CancellationToken ct)
    {
        if (Unsupported != null) return null;
        if (size <= 0) { Unsupported = "The file's size is unknown"; return null; }
        var asked = index ??= Index();
        JToken found;
        try { found = await asked; }
        catch (Exception) { if (index == asked) index = null; return null; }
        if (!(found is JObject) || !(found["points"] is JArray points) || points.Count == 0)
        {
            Unsupported = "This file has no keyframe index";
            return null;
        }
        int lo = 0, hi = points.Count-1;
        while (lo < hi)
        {
            int mid = (lo+hi+1)/2;
            if ((double)points[mid][0] <= at*1000) lo = mid;
            else hi = mid-1;
        }
        // One read per keyframe, shared by every tile and every key press that asks for it.
        if (!reads.TryGetValue(lo,out var read)) reads[lo] = read = Read(points[lo],found);
        var file = await read;
        if (file == null) reads.Remove(lo);
        ct.ThrowIfCancellationRequested();
        return file;
    }

    async Task<string> Read(JToken p, JToken found)
    {
        string file = Path.Combine(dir,$"{size}-{p[1]}-{p[2]}.jpg");
        if (File.Exists(file)) return file;
        try
        {
            var bytes = await api.Read($"frame?size={size}&cluster={p[1]}&relative={p[2]}&track={found["track"]}&jpeg=384"
                + $"&codec={Uri.EscapeDataString((string)found["codec"] ?? "")}&private={Uri.EscapeDataString((string)found["private"] ?? "")}"
                + $"&width={found["width"]}&height={found["height"]}",default);
            if (bytes.Length < 4 || bytes[0] != 0xff || bytes[1] != 0xd8)
            {
                Unsupported = "The server sent no picture (it is older than this app)";
                return null;
            }
            string part = file + "." + Guid.NewGuid().ToString("N");
            await File.WriteAllBytesAsync(part,bytes);
            File.Move(part,file,true);
            return file;
        }
        catch (Exception) { return null; /* One frame that didn't arrive leaves an empty tile. */ }
    }
}

sealed partial class App
{
    public Func<long,IFrames> Frames;
    readonly string frameDir;
    IFrames storyboard;
    bool framesOff;
    // Frames by the second they show, so the strip slides as the target moves instead of reloading.
    readonly Dictionary<long,string> frameAt = new Dictionary<long,string>();
    // Seconds asked for and not here yet, and those that failed with when, so one isn't asked for over and over.
    readonly HashSet<long> flying = new HashSet<long>();
    long lastStep = -1000, focusUntil;
    readonly Dictionary<long,long> missed = new Dictionary<long,long>();
    readonly List<long> waits = new List<long>();
    TaskCompletionSource<bool> landing;
    int travel = 1;
    bool reported;
    public Task SamplesReady => flying.Count == 0 ? Task.CompletedTask : (landing ??= new TaskCompletionSource<bool>()).Task;

    // The film's own shape for the timeline's pictures, so none of a wide film is cut off to fit a tile.
    double FrameShape => storyboard?.Shape > 0 ? Math.Max(1.2,Math.Min(2.8,storyboard.Shape)) : 16/9.0;

    void OpenFrames(IFrames frames)
    {
        CloseFrames();
        storyboard = frames;
        framesOff = frames == null;
        reported = false;
        _ = frames?.Warm();
    }

    void CloseFrames()
    {
        storyboard = null;
        lastStep = -1000;
        focusUntil = 0;
        frameAt.Clear();
        flying.Clear();
        missed.Clear();
        waits.Clear();
        landing?.TrySetResult(true);
        landing = null;
    }

    // Asks for the pictures the timeline is showing, and the two the next presses in the same direction will
    // reveal. Each is asked for the moment it is wanted and shown the moment it lands: one that is slow to
    // arrive holds up nothing else.
    void Sample(int sign = 0, bool prime = false)
    {
        if (sign != 0) travel = sign;
        if (storyboard == null || framesOff || (!Time.Active && !prime)) return;
        double center = prime ? Time.Position : Time.Target;
        long now = clock.ElapsedMilliseconds;
        // While a held arrow moves the target, spend the available slots on the marker.
        // The last key handler and the player clock both refill the strip once it stops.
        if (sign != 0)
        {
            focusUntil = now - lastStep < 180 ? now + 145 : 0;
            lastStep = now;
        }
        // Pause is a useful signal of intent. Prepare the first step in either direction once,
        // without polling for frames throughout the film or moving the decoder.
        foreach (int slot in prime ? new[] {1,-1,0,2,-2} : new[] {0,1,-1,2,-2,3*travel,4*travel})
        {
            if (!prime && slot != 0 && now < focusUntil) break;
            // The picture under the marker may go when the others are still on their way.
            if (flying.Count >= (slot == 0 ? 7 : 5)) continue;
            double at = center + slot*10;
            long second = (long)Math.Round(at);
            if (at < 0 || at >= Time.Duration || frameAt.ContainsKey(second) || flying.Contains(second)) continue;
            if (missed.TryGetValue(second,out long failed) && now-failed < 4000) continue;
            flying.Add(second);
            _ = Fetch(storyboard,at,second);
        }
    }

    async Task Fetch(IFrames frames, double at, long second)
    {
        long began = clock.ElapsedMilliseconds;
        string path = null;
        try { path = await frames.ReadFrame(at,default); }
        catch (Exception ex) { Fail(ex); }
        if (frames != storyboard) return; // That film has been closed.
        flying.Remove(second);
        if (path != null)
        {
            frameAt[second] = path;
            waits.Add(clock.ElapsedMilliseconds-began);
            if (Time.Active) Redraw();
        }
        else if (frames.Unsupported != null && !framesOff)
        {
            framesOff = true;
            frameAt.Clear();
            Log("native-frames", frames.Unsupported, Join(player.Mode, player.Tracks?.Format));
            Redraw();
        }
        else missed[second] = clock.ElapsedMilliseconds;
        Sample();
        if (flying.Count == 0) { landing?.TrySetResult(true); landing = null; }
    }

    // How the pictures did, once per film and again whenever one kept somebody waiting.
    void ReportFrames()
    {
        var fetched = waits.Where(ms => ms >= 20).OrderBy(ms => ms).ToList();
        waits.Clear();
        if (fetched.Count == 0 || reported && fetched.Last() < 1500 && flying.Count == 0) return;
        reported = true;
        Log("native-perf", "Timeline pictures", $"{fetched.Count} fetched, median {fetched[fetched.Count/2]} ms, slowest {fetched.Last()} ms, " +
            $"{flying.Count} still on their way at the end");
    }
}
