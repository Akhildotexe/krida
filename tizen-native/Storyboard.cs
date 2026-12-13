using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

// Wrap a single compressed block from /api/frame as an in-memory Matroska clip.
// The metadata decoder can read this without stopping or opening a second movie player.
static class SingleFrame
{
    static byte[] Number(int n)
    {
        var bytes = BitConverter.GetBytes(n);
        if (BitConverter.IsLittleEndian) Array.Reverse(bytes);
        return bytes.SkipWhile((b,i) => b == 0 && i < 3).ToArray();
    }
    static byte[] Element(int tag, params byte[][] data)
    {
        int length = data.Sum(a => a.Length);
        using var stream = new MemoryStream(length+8);
        void Put(byte[] bytes) => stream.Write(bytes,0,bytes.Length);
        Put(Number(tag));
        Put(Number(length | 0x10000000));
        foreach (var part in data) Put(part);
        return stream.ToArray();
    }
    public static byte[] Wrap(JToken idx, byte[] sample)
    {
        var header = Element(0x1a45dfa3,Element(0x4282,Encoding.ASCII.GetBytes("matroska")),
            Element(0x4287,Number(4)),Element(0x4285,Number(2)));
        var name = Encoding.ASCII.GetBytes("Krida");
        var info = Element(0x1549a966,Element(0x2ad7b1,Number(1000000)),Element(0x4d80,name),Element(0x5741,name),
            Element(0x4489,new byte[] { 0x44,0x7a,0,0 })); // 1000 ms, big-endian float
        var track = Element(0xae,Element(0xd7,Number(1)),Element(0x73c5,Number(1)),Element(0x83,Number(1)),
            Element(0x86,Encoding.ASCII.GetBytes((string)idx["codec"])),Element(0x63a2,Convert.FromBase64String((string)idx["private"])),
            Element(0xe0,Element(0xb0,Number((int)idx["width"])),Element(0xba,Number((int)idx["height"]))));
        var cluster = Element(0x1f43b675,Element(0xe7,Number(0)),Element(0xa3,new byte[]{0x81,0,0,0x80},sample));
        var segment = Element(0x18538067,info,Element(0x1654ae6b,track),cluster);
        var clip = new byte[header.Length+segment.Length];
        header.CopyTo(clip,0);
        segment.CopyTo(clip,header.Length);
        return clip;
    }
}

interface IFrames
{
    Task<string> ReadFrame(double at, CancellationToken ct);
    void Clear();
}

sealed class Storyboard : IFrames
{
    readonly Api api;
    readonly long size;
    readonly Func<byte[],int,int,Task<string>> decode;
    readonly Dictionary<int,string> cache = new Dictionary<int,string>();
    readonly Queue<int> order = new Queue<int>();
    JToken index;
    bool unsupported;

    public Storyboard(Api api, long size, Func<byte[],int,int,Task<string>> decode)
    {
        this.api = api; this.size = size; this.decode = decode;
    }
    public async Task<string> ReadFrame(double at, CancellationToken ct)
    {
        if (unsupported || size <= 0) return null;
        index ??= await api.Data("frames?size="+size,ct);
        if (!(index is JObject) || !(index["points"] is JArray points) || points.Count == 0)
        {
            unsupported = true;
            return null;
        }
        int lo = 0, hi = points.Count-1;
        while (lo < hi)
        {
            int mid = (lo+hi+1)/2;
            if ((double)points[mid][0] <= at*1000) lo = mid;
            else hi = mid-1;
        }
        if (cache.TryGetValue(lo,out var path)) return path;
        var p = points[lo];
        var bytes = await api.Read($"frame?size={size}&cluster={p[1]}&relative={p[2]}&track={index["track"]}",ct);
        ct.ThrowIfCancellationRequested();
        var picture = SingleFrame.Wrap(index,bytes);
        path = await decode(picture,(int)index["width"],(int)index["height"]);
        if (path == null) { unsupported = true; return null; }
        if (ct.IsCancellationRequested) { Delete(path); return null; }
        cache[lo] = path;
        order.Enqueue(lo);
        if (order.Count > 24)
        {
            int old = order.Dequeue();
            Delete(cache[old]);
            cache.Remove(old);
        }
        return path;
    }
    static void Delete(string path) { try { File.Delete(path); } catch (IOException) { } }
    public void Clear()
    {
        foreach (var path in cache.Values) Delete(path);
        cache.Clear();
        order.Clear();
    }
}

sealed partial class App
{
    public Func<long,IFrames> Frames;
    IFrames storyboard;
    CancellationTokenSource sampleRequest;
    readonly Dictionary<int,string> samples = new Dictionary<int,string>();
    public Task SamplesReady { get; private set; } = Task.CompletedTask;
    void StopSamples()
    {
        sampleRequest?.Cancel();
        sampleRequest?.Dispose();
        sampleRequest = null;
        samples.Clear();
    }
    void Sample()
    {
        if (storyboard == null || !SamplesReady.IsCompleted && sampleRequest != null) return;
        sampleRequest?.Dispose();
        sampleRequest = new CancellationTokenSource();
        SamplesReady = ReadSamples(storyboard,sampleRequest.Token);
    }

    // Keep one request in flight during a hold. Sample the newest target on each completion.
    // Repeated keys must never starve the filmstrip or queue a seek for every intervening frame.
    async Task ReadSamples(IFrames frames,CancellationToken ct)
    {
        try
        {
            await Task.Delay(60,ct);
            double target;
            do
            {
                target = Time.Target;
                foreach (int slot in new[] {0,1,-1,2,-2})
                {
                    double at = target + slot*10;
                    if (at < 0 || at >= Time.Duration) continue;
                    var path = await frames.ReadFrame(at,ct);
                    ct.ThrowIfCancellationRequested();
                    if (path == null) return;
                    if (slot == 0)
                    {
                        samples.Clear();
                        samples[0] = path;
                        Redraw();
                        await Task.Delay(80,ct);
                    }
                    else if (target == Time.Target)
                    {
                        samples[slot] = path;
                        Redraw();
                    }
                    if (target != Time.Target) break;
                }
            } while (target != Time.Target);
        }
        catch (Exception) { /* Unindexed media still previews with the paused decoder. */ }
    }
}
