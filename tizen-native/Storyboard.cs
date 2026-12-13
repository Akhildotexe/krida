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
        index ??= api.Data("frames?size="+size,default);
        JToken found;
        try { found = await index; }
        catch (Exception ex) { index = null; Unsupported = "Keyframe index: " + ex.Message; return null; }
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
    CancellationTokenSource sampleRequest;
    // Frames by the second they show, so the strip slides as the target moves instead of reloading.
    readonly Dictionary<long,string> frameAt = new Dictionary<long,string>();
    public Task SamplesReady { get; private set; } = Task.CompletedTask;
    void StopSamples()
    {
        sampleRequest?.Cancel();
        sampleRequest?.Dispose();
        sampleRequest = null;
    }
    void Sample()
    {
        if (storyboard == null || framesOff || !SamplesReady.IsCompleted && sampleRequest != null) return;
        sampleRequest?.Dispose();
        sampleRequest = new CancellationTokenSource();
        SamplesReady = ReadSamples(storyboard,sampleRequest.Token);
    }

    // One pass at a time during a hold, always for the newest target: the five tiles are asked for together
    // and each is shown as it lands.
    async Task ReadSamples(IFrames frames,CancellationToken ct)
    {
        long began = clock.ElapsedMilliseconds;
        try
        {
            double target;
            do
            {
                target = Time.Target;
                double from = target;
                int landed = 0;
                async Task Tile(int slot)
                {
                    double at = from + slot*10;
                    long second = (long)Math.Round(at);
                    if (at < 0 || at >= Time.Duration || frameAt.ContainsKey(second)) return;
                    var path = await frames.ReadFrame(at,ct);
                    if (path == null || ct.IsCancellationRequested) return;
                    frameAt[second] = path;
                    landed++;
                    Redraw();
                }
                await Task.WhenAll(new[] {0,1,-1,2,-2}.Select(Tile));
                ct.ThrowIfCancellationRequested();
                if (frames.Unsupported != null)
                {
                    framesOff = true;
                    frameAt.Clear();
                    Log("native-frames", frames.Unsupported, Join(player.Mode, player.Tracks?.Format));
                    Redraw();
                    return;
                }
                if (began > 0 && landed > 0)
                {
                    Log("native-perf", "Timeline pictures", $"{clock.ElapsedMilliseconds-began} ms to the first {landed}");
                    began = 0;
                }
            } while (target != Time.Target);
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { Fail(ex); }
    }
}
