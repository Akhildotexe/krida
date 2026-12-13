using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

// Logical 1080p coordinates. Keys keep moving artwork attached to its native actor.
readonly struct Layer
{
    public readonly string Kind, Value, Key;
    public readonly int X, Y, W, H, Size, Radius;
    public readonly float Alpha;
    public readonly bool Bold, Ink;
    public Layer(string kind, string value, int x, int y, int w, int h, int size = 0, float alpha = 1,
        int radius = 0, bool bold = false, bool ink = false, string key = null)
    {
        Kind = kind; Value = value ?? ""; X = x; Y = y; W = w; H = h; Size = size; Alpha = alpha;
        Radius = radius; Bold = bold; Ink = ink; Key = key;
    }
    public bool Equals(Layer other) => Kind == other.Kind && Value == other.Value && X == other.X && Y == other.Y &&
        W == other.W && H == other.H && Size == other.Size && Alpha == other.Alpha && Radius == other.Radius &&
        Bold == other.Bold && Ink == other.Ink && Key == other.Key;
}

sealed partial class App
{
    readonly List<Layer> layers = new List<Layer>(100);
    void Text(string text, int x, int y, int w, int size, float alpha = 1, bool bold = false, string align = "label",
        bool ink = false, int lines = 1) =>
        layers.Add(new Layer(align, text, x, y, w, lines == 1 ? size*3/2 : size*lines*5/4, size, alpha, 0, bold, ink));
    void Box(int x, int y, int w, int h, float alpha = 1, bool light = false, int radius = 0, string key = null)
    {
        if (w > 0 && h > 0) layers.Add(new Layer("box", light ? "white" : "black", x, y, w, h, 0, alpha, radius, key:key));
    }
    void Icon(string icon, int x, int y, int size, bool ink = false, float alpha = 1) =>
        Image("res:" + icon + (ink ? "-ink" : ""), x,y,size,size,0,alpha);
    void Image(string url, int x, int y, int w, int h, int radius = 0, float alpha = 1,
        string kind = "poster", string key = null)
    {
        if (string.IsNullOrWhiteSpace(url)) return;
        if (url.StartsWith("res:")) kind = "asset";
        else if (kind != "frame" && !url.StartsWith("https://", StringComparison.Ordinal)) return;
        layers.Add(new Layer(kind,url,x,y,w,h,0,alpha,radius,key:key));
    }
    void Pill(string name, int x, int y, int w, int h, bool focus, int size = 30, float shade = .13f, string icon = null)
    {
        if (focus || shade > 0) Box(x,y,w,h,focus ? 1 : shade,true,h/2);
        if (icon != null) Icon(icon,x+25,y+(h-size)/2,size,focus);
        int inset = icon != null ? size+46 : 0;
        Text(name,x+inset,y+(h-size*3/2)/2,w-inset-(icon == null ? 0 : 14),size,1,true,
            icon == null ? "center" : "label",focus);
    }
    static string Stamp(double seconds)
    {
        var t = TimeSpan.FromSeconds(Math.Max(0, seconds));
        return (t.TotalHours >= 1 ? (int)t.TotalHours + ":" : "") + $"{t.Minutes:00}:{t.Seconds:00}";
    }
    static string Join(params string[] bits) => string.Join("   ·   ", bits.Where(s => !string.IsNullOrWhiteSpace(s)));
    static string Episode(JToken m) => m?["episode"] == null ? null : $"S{m["season"]} E{m["episode"]}";
    static string Tags(JToken s, string key) => string.Join(" ", ArrayOf(s[key]).Select(v => (string)v).Take(3));
    JToken Info(JToken item, string key)
    {
        metadata.TryGetValue(Api.Id(item), out var info);
        return item[key]?.Type != JTokenType.Null && item[key] != null ? item[key] : info?[key];
    }
    string ArtUrl(JToken item, string key)
    {
        var id = Api.Id(item);
        var url = (string)Info(item,key);
        if (key == "poster" && id.StartsWith("tt") && url?.StartsWith("https://images.justwatch.com/") == true)
            return $"https://images.metahub.space/poster/medium/{id}/img";
        if (url?.StartsWith("https://") == true) return url;
        return id.StartsWith("tt") ? $"https://images.metahub.space/{key}/medium/{id}/img" : null;
    }
    string Facts(JToken item)
    {
        var facts = Info(item,"facts") as JObject;
        var ratings = facts?["ratings"] as JObject ?? item["ratings"] as JObject;
        string score = (string)(ratings?["imdb"] ?? Info(item,"imdbRating"));
        var rt = ratings?["tomatoes"];
        return Join((string)item["type"] == "series" ? "Series" : "Movie",
            (string)ArrayOf(Info(item,"genres")).FirstOrDefault(), (string)Info(item,"year"),
            (string)Info(item,"runtime"), (string)(facts?["certification"] ?? item["certification"]),
            string.IsNullOrEmpty(score) ? null : "IMDb " + score, rt?.Type == JTokenType.Integer ? $"RT {rt}%" : null);
    }
    void Logo(JToken item, int x, int y, int w, int h, int size, bool right = false)
    {
        if (racing) return;
        var logo = ArtUrl(item,"logo");
        if (logo != null) Image(logo,x,y,w,h,kind:"logo");
        else Text((string)item["name"],x,y+h-size*3/2,w,size,1,true,right ? "right" : "label");
    }
    void FeatureArt(JToken item, int x, int y, int w, int h, int radius, bool full = false)
    {
        string url = (racing ? null : ArtUrl(item,"background")) ?? ArtUrl(item,"poster");
        Image(url,x,y,w,h,radius,1,"backdrop","feature:"+Api.Id(item));
        if (clip != null && PreviewItem != null)
            layers.Add(new Layer("video",clip,x,y,w,h,radius:radius));
        if (full) Image("res:left",x,y,1430,h);
        Image("res:bottom",x,y+h/3,w,h-h/3,radius,full ? .75f : .94f);
    }
    void Progress(JToken item, int x, int y, int w)
    {
        if (!resumes.TryGetValue(Api.Id(item), out var p) || (bool?)p["finished"] == true || !((double?)p["duration"] > 0)) return;
        Box(x,y,w,8,.4f,true,4);
        Box(x,y,(int)(w*Math.Min(1,(double)p["position"]/(double)p["duration"])),8,1,true,4);
    }
    void Poster(JToken item, int x, int y, int w, int h, string key, bool focus = false, bool progress = false)
    {
        if (focus) Box(x-4,y-4,w+8,h+8,1,true,15,"selection");
        Box(x,y,w,h,1,false,11);
        Box(x,y,w,h,.09f,true,11);
        Text((string)item["name"],x+12,y+28,w-24,26,.86f,true,"center",lines:2);
        Image(ArtUrl(item,"poster"),x,y,w,h,11,key:key);
        if (progress) Progress(item,x+3,y+h-10,w-6);
    }

    public List<Layer> Draw()
    {
        layers.Clear();
        if (Page != Screen.Video) Box(0,0,1920,1080);
        switch (Page)
        {
            case Screen.Profiles: DrawProfiles(); break;
            case Screen.Keyboard: if (signing) DrawLogin(); else DrawSearch(); break;
            case Screen.Browse: if (tab == 1) DrawSearch(); else DrawBrowse(); break;
            case Screen.Video: DrawVideo(); break;
            default: DrawTitle(); break;
        }
        if (busy || message != null)
        {
            var status = message ?? (Page == Screen.Keyboard ? "Signing in…" : Page == Screen.Sources || Page == Screen.Title ?
                "Loading…" : Page == Screen.Video ? "Saving progress…" : "Opening…");
            Box(500,928,920,82,.96f,false,41);
            Text(status,520,946,880,30,1,true,"center");
        }
        return layers;
    }
}
