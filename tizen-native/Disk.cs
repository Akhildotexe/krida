using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Krida;

// What the app keeps between launches so a screen can draw before the network answers:
// each profile's Home and Library, the catalog rows and title details.
sealed class Disk
{
    readonly string dir;
    public Disk(string dir) { this.dir = dir; Directory.CreateDirectory(dir); }
    string File(string name) => Path.Combine(dir, name + ".json");
    public JToken Read(string name)
    {
        try { return JToken.Parse(System.IO.File.ReadAllText(File(name))); }
        catch (Exception) { return null; }
    }
    public void Write(string name, JToken data)
    {
        // Serialized here, on the app's thread, then written off it through a temporary file.
        string text = data.ToString(Formatting.None), file = File(name);
        _ = Task.Run(() => {
            try
            {
                string part = file + "." + Guid.NewGuid().ToString("N");
                System.IO.File.WriteAllText(part, text);
                System.IO.File.Move(part, file, true);
            }
            catch (Exception) { /* A cache that didn't save costs one slower start. */ }
        });
    }
    public void Remove(string name) { try { System.IO.File.Delete(File(name)); } catch (Exception) { } }
}

// Posters, backdrops and logos on disk. A picture is downloaded once; after that a card shows it straight away,
// also on the next launch. The newest request goes first, so what's on screen wins over what was scrolled past.
sealed class Art
{
    // Not readonly: the host test swaps in a slow connection to see what a weak Wi-Fi shows.
    internal static HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
    const int Parallel = 6, Keep = 1800;
    readonly string dir;
    readonly Dictionary<string,string> have = new Dictionary<string,string>();
    readonly Dictionary<string,long> failed = new Dictionary<string,long>();
    readonly LinkedList<(string url, string name)> queue = new LinkedList<(string,string)>();
    readonly HashSet<string> pending = new HashSet<string>();
    int active;
    public Action Changed = () => {};
    public Func<long> Now = () => Environment.TickCount64;
    public int Downloads { get; private set; }

    public Art(string dir)
    {
        this.dir = dir;
        Directory.CreateDirectory(dir);
        var files = new DirectoryInfo(dir).GetFiles();
        foreach (var f in files)
            if (f.Extension == ".part") { try { f.Delete(); } catch (Exception) { } }
            else have[System.IO.Path.GetFileNameWithoutExtension(f.Name)] = f.FullName;
        if (have.Count <= Keep) return;
        // Over the cap: drop the pictures that were opened longest ago.
        foreach (var f in files.Where(f => f.Extension != ".part").OrderBy(f => f.LastAccessTimeUtc).Take(have.Count - Keep*3/4))
        {
            have.Remove(System.IO.Path.GetFileNameWithoutExtension(f.Name));
            try { f.Delete(); } catch (Exception) { }
        }
    }

    readonly Dictionary<string,string> named = new Dictionary<string,string>();
    string Name(string url)
    {
        if (named.TryGetValue(url, out var name)) return name;
        using var sha = SHA1.Create();
        name = string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(url)).Take(12).Select(b => b.ToString("x2")));
        if (named.Count > 6000) named.Clear();
        return named[url] = name;
    }

    readonly Dictionary<string,(int w,int h)> sizes = new Dictionary<string,(int,int)>();
    /// A saved PNG's width and height (zeros for other kinds), so a logo can be placed by its own shape.
    public (int w, int h) Size(string file)
    {
        if (!sizes.TryGetValue(file, out var size)) sizes[file] = size = Png.Size(file);
        return size;
    }

    /// The local file for a picture, or null while it downloads (the screen is redrawn when it lands).
    public string Path(string url) => Find(url, true);
    /// Fetch a picture that is about to be needed, behind anything already on screen.
    public void Warm(string url) { if (!string.IsNullOrEmpty(url)) Find(url, false); }
    public bool Has(string url) => url != null && have.ContainsKey(Name(url));

    string Find(string url, bool first)
    {
        string name = Name(url);
        if (have.TryGetValue(name, out var file)) return file;
        if (failed.TryGetValue(name, out long until) && Now() < until) return null;
        if (pending.Add(name))
        {
            if (first) queue.AddFirst((url,name)); else queue.AddLast((url,name));
            Pump();
        }
        else if (first)
        {
            // Already waiting: move it to the front.
            var node = queue.First;
            while (node != null && node.Value.name != name) node = node.Next;
            if (node != null && node != queue.First) { queue.Remove(node); queue.AddFirst(node); }
        }
        return null;
    }

    void Pump()
    {
        while (active < Parallel && queue.Count > 0)
        {
            var next = queue.First.Value;
            queue.RemoveFirst();
            active++;
            _ = Fetch(next.url, next.name);
        }
    }

    async Task Fetch(string url, string name)
    {
        bool ok = false;
        try
        {
            var bytes = await Http.GetByteArrayAsync(url);
            string ext = bytes.Length > 12 && bytes[0] == 0xff && bytes[1] == 0xd8 ? ".jpg" :
                bytes.Length > 12 && bytes[0] == 0x89 && bytes[1] == 0x50 ? ".png" :
                bytes.Length > 12 && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P' ? ".webp" :
                bytes.Length > 12 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' ? ".gif" : null;
            if (ext == ".png") bytes = await Task.Run(() => Png.Trim(bytes));
            if (ext != null)
            {
                string file = System.IO.Path.Combine(dir, name + ext), part = file + ".part";
                await File.WriteAllBytesAsync(part, bytes);
                File.Move(part, file, true);
                have[name] = file;
                Downloads++;
                ok = true;
            }
        }
        catch (Exception) { }
        // A picture that isn't there (many titles have no logo) isn't asked for again for ten minutes.
        if (!ok) failed[name] = Now() + 600000;
        pending.Remove(name);
        active--;
        Pump();
        if (ok) Changed();
    }
}

// Title logos arrive as art floating in a larger transparent canvas, so a logo placed at the page margin
// looks pushed in and sits at a different place for every title. The empty border is cut off once, when
// the logo is saved, and the screen then places the art itself.
static class Png
{
    static int Int(byte[] b, int at) => b[at] << 24 | b[at+1] << 16 | b[at+2] << 8 | b[at+3];
    static readonly uint[] Table = Enumerable.Range(0,256).Select(n => {
        uint c = (uint)n;
        for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xedb88320 ^ (c >> 1) : c >> 1;
        return c;
    }).ToArray();

    /// A PNG's width and height from its header, or zeros for anything else.
    public static (int w, int h) Size(string file)
    {
        try
        {
            var head = new byte[24];
            using var stream = System.IO.File.OpenRead(file);
            if (stream.Read(head,0,24) < 24 || head[0] != 0x89 || head[1] != 0x50 || Int(head,12) != 0x49484452) return (0,0);
            return (Int(head,16), Int(head,20));
        }
        catch (Exception) { return (0,0); }
    }

    /// The same picture without its transparent border. Anything this can't read comes back unchanged.
    public static byte[] Trim(byte[] png)
    {
        try
        {
            if (png.Length < 57 || Int(png,12) != 0x49484452) return png;
            int w = Int(png,16), h = Int(png,20);
            // 8-bit RGBA, not interlaced: what logos are.
            if (png[24] != 8 || png[25] != 6 || png[28] != 0 || w < 8 || h < 8 || (long)w*h > 4_000_000) return png;
            using var packed = new MemoryStream();
            for (int at = 8; at+12 <= png.Length;)
            {
                int length = Int(png,at);
                if (length < 0 || at+12+length > png.Length) return png;
                if (Int(png,at+4) == 0x49444154) packed.Write(png,at+8,length);
                at += 12+length;
            }
            // The TV's .NET has plain deflate only, so the two-byte zlib header is stepped over here
            // and written by hand below, with the checksum zlib ends on.
            packed.Position = 2;
            int stride = w*4;
            var raw = new byte[(stride+1)*h];
            using (var inflate = new System.IO.Compression.DeflateStream(packed,System.IO.Compression.CompressionMode.Decompress))
                for (int got = 0; got < raw.Length;)
                {
                    int n = inflate.Read(raw,got,raw.Length-got);
                    if (n <= 0) return png;
                    got += n;
                }
            var px = new byte[stride*h];
            for (int y = 0; y < h; y++)
            {
                int from = y*(stride+1), row = y*stride, above = row-stride;
                int filter = raw[from];
                for (int i = 0; i < stride; i++)
                {
                    int a = i >= 4 ? px[row+i-4] : 0, b = y > 0 ? px[above+i] : 0, c = i >= 4 && y > 0 ? px[above+i-4] : 0;
                    int add = filter == 1 ? a : filter == 2 ? b : filter == 3 ? (a+b)/2 : filter == 4 ? Paeth(a,b,c) : 0;
                    px[row+i] = (byte)(raw[from+1+i] + add);
                }
            }
            int left = w, right = -1, top = h, bottom = -1;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                    if (px[y*stride+x*4+3] > 12)
                    {
                        if (x < left) left = x;
                        if (x > right) right = x;
                        if (y < top) top = y;
                        bottom = y;
                    }
            if (right < left || (left < 3 && top < 3 && right > w-4 && bottom > h-4)) return png;
            int cw = right-left+1, ch = bottom-top+1;
            var rows = new byte[(cw*4+1)*ch];
            for (int y = 0; y < ch; y++) Buffer.BlockCopy(px,(top+y)*stride+left*4,rows,y*(cw*4+1)+1,cw*4);
            using var squeezed = new MemoryStream();
            squeezed.WriteByte(0x78); squeezed.WriteByte(0x01);
            using (var deflate = new System.IO.Compression.DeflateStream(squeezed,System.IO.Compression.CompressionLevel.Fastest,true))
                deflate.Write(rows,0,rows.Length);
            uint s1 = 1, s2 = 0;
            foreach (byte b in rows) { s1 = (s1+b) % 65521; s2 = (s2+s1) % 65521; }
            var sum = new byte[4];
            Put(sum,0,(int)(s2 << 16 | s1));
            squeezed.Write(sum,0,4);
            using var file = new MemoryStream();
            file.Write(png,0,8);
            var header = new byte[13];
            Put(header,0,cw); Put(header,4,ch);
            header[8] = 8; header[9] = 6;
            Chunk(file,"IHDR",header);
            Chunk(file,"IDAT",squeezed.ToArray());
            Chunk(file,"IEND",Array.Empty<byte>());
            return file.ToArray();
        }
        catch (Exception) { return png; }
    }

    static int Paeth(int a, int b, int c)
    {
        int p = a+b-c, pa = Math.Abs(p-a), pb = Math.Abs(p-b), pc = Math.Abs(p-c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    static void Put(byte[] b, int at, int v) { b[at] = (byte)(v >> 24); b[at+1] = (byte)(v >> 16); b[at+2] = (byte)(v >> 8); b[at+3] = (byte)v; }
    static void Chunk(Stream to, string type, byte[] data)
    {
        var head = new byte[8];
        Put(head,0,data.Length);
        Encoding.ASCII.GetBytes(type,0,4,head,4);
        to.Write(head,0,8);
        to.Write(data,0,data.Length);
        uint crc = 0xffffffff;
        for (int i = 4; i < 8; i++) crc = Table[(crc ^ head[i]) & 0xff] ^ (crc >> 8);
        foreach (byte d in data) crc = Table[(crc ^ d) & 0xff] ^ (crc >> 8);
        var tail = new byte[4];
        Put(tail,0,(int)(crc ^ 0xffffffff));
        to.Write(tail,0,4);
    }
}
