using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

// Logical 1080p coordinates. A layer with a key keeps its native actor between frames, so the
// renderer can glide it to a new place, size or opacity instead of redrawing it there.
readonly struct Layer
{
    public readonly string Kind, Value, Key;
    public readonly int X, Y, W, H, Size, Radius;
    public readonly float Alpha, Scale;
    // Mark: this shows where the remote is (an outline, a pill). It moves at the quicker pace, to keep up with it.
    public readonly bool Bold, Ink, Mark;
    public Layer(string kind, string value, int x, int y, int w, int h, int size = 0, float alpha = 1,
        int radius = 0, bool bold = false, bool ink = false, string key = null, float scale = 1, bool mark = false)
    {
        Kind = kind; Value = value ?? ""; X = x; Y = y; W = w; H = h; Size = size; Alpha = alpha;
        Radius = radius; Bold = bold; Ink = ink; Key = key; Scale = scale; Mark = mark;
    }
    public bool Equals(Layer other) => Kind == other.Kind && Value == other.Value && X == other.X && Y == other.Y &&
        W == other.W && H == other.H && Size == other.Size && Alpha == other.Alpha && Radius == other.Radius &&
        Bold == other.Bold && Ink == other.Ink && Key == other.Key && Scale == other.Scale && Mark == other.Mark;
}

// One scale for the whole app, so every screen spaces and sizes things the same way.
static class T
{
    public const int Edge = 96;                       // left and right page margin
    public const int Display = 46, Heading = 36, Title = 31, Body = 28, Meta = 25, Small = 22;
    public const float Dim = .74f, Faint = .5f, Glass = .13f, Raised = .22f;
    public const int Card = 12, Panel = 24;
}

sealed partial class App
{
    readonly List<Layer> layers = new List<Layer>(160);
    // Ranges in drawing order. A tab moves its content, a scroll moves only the cards,
    // and moving within a grid brings the new outline in with just its poster.
    public int ContentStart { get; private set; }
    public int ContentEnd { get; private set; }
    public int CardsStart { get; private set; }
    public int CardsEnd { get; private set; }
    public int FocusStart { get; private set; }
    public int FocusEnd { get; private set; }
    // Home's wide card: its outline and the pictures inside it. It stays where it is while a row changes.
    public int FrameStart { get; private set; }
    public int FrameEnd { get; private set; }
    public (int tab, int row, int column, int scroll) BrowsePosition =>
        (Array.IndexOf(navOrder,tab), tab == 0 && featured ? -1 : Row,
         Current?.Column ?? 0, Current?.Top ?? 0);
    void Text(string text, int x, int y, int w, int size, float alpha = 1, bool bold = false, string align = "label",
        bool ink = false, int lines = 1, string key = null, float scale = 1)
    {
        if (string.IsNullOrEmpty(text)) return;
        // A paragraph ("para") starts at the top of its box and has a line and a half per line: the TV's own
        // font is taller than a box of 1.25 lines allowed, and it showed a two-line description as one cut line.
        int tall = lines == 1 ? size*3/2 : align == "para" ? size*lines*3/2 : size*lines*5/4;
        layers.Add(new Layer(align, text, x, y, w, tall, size, alpha, 0, bold, ink, key, scale));
    }
    void Box(int x, int y, int w, int h, float alpha = 1, bool light = false, int radius = 0, string key = null, bool mark = false)
    {
        if (w > 0 && h > 0) layers.Add(new Layer("box", light ? "white" : "black", x, y, w, h, 0, alpha, radius, key:key, mark:mark));
    }
    void Icon(string icon, int x, int y, int size, bool ink = false, float alpha = 1, string key = null) =>
        layers.Add(new Layer("asset","res:" + icon + (ink ? "-ink" : ""),x,y,size,size,0,alpha,key:key));
    void Shade(string edge, int x, int y, int w, int h, float alpha = 1, int radius = 0, string key = null) =>
        layers.Add(new Layer("asset","res:" + edge,x,y,w,h,0,alpha,radius,key:key));

    // Remote pictures come from the disk cache, so a card that was seen once appears at once the next time.
    bool Image(string url, int x, int y, int w, int h, int radius = 0, float alpha = 1,
        string kind = "poster", string key = null, float scale = 1)
    {
        if (string.IsNullOrWhiteSpace(url)) return false;
        string file = kind == "frame" ? url : art.Path(url);
        if (file == null) return false;
        layers.Add(new Layer(kind,file,x,y,w,h,0,alpha,radius,key:key,scale:scale));
        return true;
    }

    // Width a label needs, near enough to size a pill around it without measuring text on the device.
    static int Wide(string text, int size, bool bold = true) =>
        (int)Math.Ceiling((text ?? "").Sum(c => char.IsUpper(c) || char.IsDigit(c) ? .64 : c == ' ' ? .3 : "iljtf.,:;'·".IndexOf(c) >= 0 ? .32 : .54) * size * (bold ? 1.04 : 1));

    // A button: white with dark text under the remote, glass otherwise. Its fill is keyed, so focus fades across.
    int Button(string name, int x, int y, int h, bool focus, string icon = null, string key = null, int size = 28,
        int w = 0, float shade = T.Glass)
    {
        int inset = icon != null ? size + 22 : 0;
        if (w == 0) w = Wide(name,size) + inset + 64;
        Box(x,y,w,h,focus ? 1 : shade,true,h/2,key == null ? null : "btn:" + key);
        int left = x + (w - Wide(name,size) - inset)/2;
        if (icon != null) Icon(icon,left,y+(h-size)/2,size,focus);
        Text(name,left+inset,y+(h-size*3/2)/2,w-(left-x)-inset,size,1,true,"label",focus);
        return w;
    }
    int Badge(string text, int x, int y, bool right = false)
    {
        if (text == null) return x;
        int w = Wide(text,T.Small) + 28;
        if (right) x -= w;
        Box(x,y,w,40,.78f,false,8);
        Box(x,y,w,40,.1f,true,8);
        Text(text,x,y+4,w,T.Small,1,true,"center");
        return right ? x-10 : x+w+10;
    }
    static string Stamp(double seconds)
    {
        var t = TimeSpan.FromSeconds(Math.Max(0, seconds));
        return (t.TotalHours >= 1 ? (int)t.TotalHours + ":" : "") + $"{t.Minutes:00}:{t.Seconds:00}";
    }
    static string Left(double seconds)
    {
        int mins = (int)Math.Ceiling(Math.Max(0,seconds)/60);
        return (mins >= 60 ? mins/60 + "h " : "") + mins%60 + "m left";
    }
    static string Join(params string[] bits) => string.Join("   ·   ", bits.Where(s => !string.IsNullOrWhiteSpace(s)));
    static string Episode(JToken m) => m?["episode"] == null ? null : $"S{m["season"]} E{m["episode"]}";
    static string Tags(JToken s, string key) => string.Join(" ", ArrayOf(s[key]).Select(v => (string)v).Take(3));
    JToken Info(JToken item, string key)
    {
        metadata.TryGetValue(Api.Id(item), out var info);
        return item[key]?.Type != JTokenType.Null && item[key] != null ? item[key] : info?[key];
    }
    string ArtUrl(JToken item, string key, string size = "medium")
    {
        var id = Api.Id(item);
        var url = (string)Info(item,key);
        if (key == "poster" && id.StartsWith("tt") && url?.StartsWith("https://images.justwatch.com/") == true)
            return $"https://images.metahub.space/poster/medium/{id}/img";
        if (id.StartsWith("tt") && (url == null || url.StartsWith("https://images.metahub.space/")))
            return $"https://images.metahub.space/{key}/{size}/{id}/img";
        return url?.StartsWith("https://") == true ? url : null;
    }
    static string Runtime(string runtime)
    {
        if (runtime == null || !int.TryParse(runtime.Split(' ')[0], out int mins) || mins < 60) return runtime;
        return mins/60 + "h" + (mins%60 > 0 ? " " + mins%60 + "m" : "");
    }
    string Facts(JToken item)
    {
        var facts = Info(item,"facts") as JObject;
        string year = (string)Info(item,"year");
        return Join((string)item["type"] == "series" ? "Series" : "Movie",
            (string)ArrayOf(Info(item,"genres")).FirstOrDefault(), year?.TrimEnd('-','–'),
            Runtime((string)Info(item,"runtime")), (string)(facts?["certification"] ?? item["certification"]));
    }
    // Home can have a Letterboxd score before the title lookup finishes. Prefer the source
    // across both replies, even if the later reply has only IMDb.
    public string PublicScore(JToken item)
    {
        var facts = (Info(item,"facts") as JObject)?["ratings"] as JObject;
        var ratings = item["ratings"] as JObject;
        var scores = item["scores"] as JObject;
        var culture = CultureInfo.InvariantCulture;
        decimal? Read(JToken value, int max) =>
            value is JValue && decimal.TryParse(((string)value)?.Replace(',','.'),NumberStyles.AllowDecimalPoint,culture,out var n)
                && n > 0 && n <= max ? n : (decimal?)null;
        decimal? From(string key, int max) =>
            Read(facts?[key],max) ?? Read(ratings?[key],max) ?? Read(scores?[key],max);

        if (From("letterboxd",5) is decimal stars) return "Letterboxd " + stars.ToString("0.0",culture) + "/5";
        if (From("tomatoes",100) is decimal critics) return "Rotten Tomatoes " + critics.ToString("0",culture) + "%";
        // Only catalog titles have a public rating here. Library entries can carry the viewer's own rating.
        var catalog = ((string)item["id"])?.StartsWith("tt") == true && item["imdbId"] == null && (string)item["ratingSource"] != "tmdb";
        var imdb = From("imdb",10) ?? Read(Info(item,"imdbRating"),10) ?? (catalog ? Read(item["rating"],10) : null);
        return imdb.HasValue ? "IMDb " + imdb.Value.ToString("0.0",culture) + "/10" : null;
    }
    // A title's logo, as large as fits the box and resting on its bottom edge: flush left, or centred.
    // The layer is the logo's own shape, so it sits exactly where the words beside it start.
    void Logo(JToken item, int x, int y, int w, int h, int size, string key = null, bool center = false, float alpha = 1)
    {
        var logo = ArtUrl(item,"logo");
        string file = logo == null || (racing && !art.Has(logo)) ? null : art.Path(logo);
        if (file == null)
        {
            if (alpha > 0) Text((string)item["name"],x,y+h-size*5/2,w,size,alpha,true,center ? "center" : "label",lines:2);
            return;
        }
        var (iw,ih) = art.Size(file);
        if (iw > 0 && ih > 0)
        {
            double k = Math.Min((double)w/iw,(double)h/ih);
            int fw = Math.Max(1,(int)(iw*k)), fh = Math.Max(1,(int)(ih*k));
            x += center ? (w-fw)/2 : 0; y += h-fh; w = fw; h = fh;
        }
        layers.Add(new Layer("logo",file,x,y,w,h,alpha:alpha,key:key));
    }
    // A title's backdrop, or its poster's picture while the backdrop is on its way or the remote is racing past.
    // With "under" the poster's picture stays beneath the backdrop, so the backdrop fades in over a picture and
    // not over an empty box.
    void Backdrop(JToken item, int x, int y, int w, int h, int radius, string key, bool large = false,
        bool trailer = true, float alpha = 1, bool under = false)
    {
        string url = ArtUrl(item,"background",large ? "large" : "medium");
        bool here = !string.IsNullOrWhiteSpace(url) && (racing ? art.Has(url) : art.Path(url) != null);
        if (!here || under) Image(ArtUrl(item,"poster"),x,y,w,h,radius,alpha,"backdrop",key + ":poster");
        if (here) Image(url,x,y,w,h,radius,alpha,"backdrop",key);
        if (trailer && clip != null && PreviewItem != null)
            layers.Add(new Layer("video",clip,x,y,w,h,radius:radius));
    }
    void Progress(JToken item, int x, int y, int w, string key = null)
    {
        if (!resumes.TryGetValue(Api.Id(item), out var p) || (bool?)p["finished"] == true || !((double?)p["duration"] > 0)) return;
        Bar(x,y,w,(double)p["position"]/(double)p["duration"],key);
    }
    void Bar(int x, int y, int w, double part, string key = null)
    {
        Box(x,y,w,6,.34f,true,3,key);
        Box(x,y,(int)(w*Math.Max(.02,Math.Min(1,part))),6,1,true,3,key == null ? null : key + ":done");
    }
    void Poster(JToken item, int x, int y, int w, int h, string key, bool progress = false, float alpha = 1)
    {
        Box(x,y,w,h,.09f*alpha,true,T.Card,key + ":slot");
        // A card whose picture hasn't arrived carries its name, unless the card is cut off by the screen's edge.
        if (!Image(ArtUrl(item,"poster"),x,y,w,h,T.Card,alpha,key:key) && alpha > 0 && y+h/2+50 <= 1080 && y >= 0 && x+w <= 1920)
            Text((string)item["name"],x+14,y+h/2-40,w-28,24,.8f*alpha,true,"center",lines:3);
        if (progress) Progress(item,x+10,y+h-18,w-20,key + ":progress");
    }
    // The outline that marks the card under the remote: white with a dark gap, behind the card.
    void Ring(int x, int y, int w, int h, int radius, string key = "ring")
    {
        Box(x-8,y-8,w+16,h+16,1,true,radius+8,key,true);
        Box(x-4,y-4,w+8,h+8,1,false,radius+4,key + ":gap",true);
    }
    // Three dots that step with the clock while something loads. A wait shorter than Patience shows none: dots
    // that come and go within a moment read as a flicker, not as news. "of" names what is waited for when one
    // place waits for one thing after another; "now" is for a wait known to be long.
    const int Patience = 400;
    readonly Dictionary<string,(long since, long seen)> dotted = new Dictionary<string,(long,long)>();
    bool waiting;
    void Dots(int x, int y, int size = 12, string of = null, bool now = false)
    {
        long t = clock.ElapsedMilliseconds;
        string id = of ?? x + ":" + y;
        // The wait the last redraws showed, or a new one.
        long since = dotted.TryGetValue(id,out var wait) && t - wait.seen < 900 ? wait.since : t;
        if (dotted.Count > 60) foreach (var old in dotted.Where(w => t - w.Value.seen > 2000).Select(w => w.Key).ToArray()) dotted.Remove(old);
        dotted[id] = (since,t);
        waiting = true;
        if (!now && t - since < Patience) return;
        int step = (int)(t/350%3);
        for (int i = 0; i < 3; i++) Box(x+i*(size*2),y,size,size,i == step ? 1 : .3f,true,size/2,"dot:" + id + ":" + i);
    }

    // Which screen this is. When it changes, the renderer lets what the old screen leaves behind dissolve over
    // the new one. Within a screen things glide. Search is one screen whether the remote is on its keys or on
    // its results.
    public string Stage => opening != null ? "opening" :
        Page == Screen.Video ? tracks ? "tracks" : settings ? "settings" : Time.Active ? "seek" : Bare ? "film" : "controls" :
        Page == Screen.Keyboard ? signing ? pin ? "pin" : "password" : "search" :
        Page == Screen.Browse ? tab == 1 ? "search" : tab == 2 ? "library" : "home" :
        Page == Screen.Sources ? player.Room != null ? "sources over the film" : "sources" : Page.ToString();

    public List<Layer> Draw()
    {
        layers.Clear();
        waiting = false;
        bool picture = Page == Screen.Video || (Page == Screen.Sources && player.Room != null && opening == null);
        // One black ground for every screen that has one, so it stays put while screens change over it.
        if (!picture || opening != null) Box(0,0,1920,1080,key:"ground");
        ContentStart = layers.Count;
        CardsStart = CardsEnd = FocusStart = FocusEnd = FrameStart = FrameEnd = 0;
        if (opening != null) DrawOpening();
        else switch (Page)
        {
            case Screen.SignIn: DrawSignIn(); break;
            case Screen.Profiles: DrawProfiles(); break;
            case Screen.Keyboard: if (signing) DrawLogin(); else DrawSearch(); break;
            case Screen.Browse: if (tab == 1) DrawSearch(); else if (tab == 2) DrawLibrary(); else DrawHome(); break;
            case Screen.Video: DrawVideo(); break;
            case Screen.Episodes: DrawEpisodes(); break;
            case Screen.Sources: DrawSources(); break;
            default: DrawTitle(); break;
        }
        ContentEnd = layers.Count;
        if (rateItem != null) DrawRating();
        if (shareCode != null) DrawShare();
        if (message != null && clock.ElapsedMilliseconds <= dismiss)
        {
            // Over the film a note sits at the top, clear of the controls, and is quiet: dark glass, not a white slab.
            bool film = Page == Screen.Video;
            int w = Math.Min(1500,Wide(message,T.Body) + 96), y = film ? 48 : 944;
            // Keyed, so a note fades in from its edge of the screen and fades out, where a screen's own words don't.
            Box(960-w/2,y,w,72,film ? .78f : .96f,!film,36,"note");
            if (film) Box(960-w/2,y,w,72,.12f,true,36,"note:glass");
            Text(message,960-w/2,y+15,w,T.Body,1,true,"center",!film,key:"note:words");
        }
        return layers;
    }
}
