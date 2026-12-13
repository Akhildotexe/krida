using System;
using System.IO;
using System.Linq;
using Tizen.Multimedia.Util;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Tizen.Multimedia;
using Tizen.NUI;
using Tizen.NUI.BaseComponents;
using Tizen.Applications;

namespace Krida;

sealed class SamsungDecoder : IDecoder, ITracks
{
    Player player;
    public Action Completed, Failed;
    string caption;
    double expires;
    bool captions;
    public string Format { get; private set; }
    public string Caption => captions && caption != null && Position < expires ? caption : null;
    PlayerTrackInfo Tracks(bool subtitle) => subtitle ? player.SubtitleTrackInfo : player.AudioTrackInfo;
    public string[] Languages(bool subtitle)
    {
        try
        {
            var tracks = Tracks(subtitle);
            var names = new string[tracks.GetCount()];
            for (int i = 0; i < names.Length; i++)
            {
                string code = tracks.GetLanguageCode(i);
                names[i] = string.IsNullOrWhiteSpace(code) ? "Track " + (i+1) : code.ToUpperInvariant() + "   " + (i+1);
            }
            return names;
        }
        catch (NotSupportedException) { return Array.Empty<string>(); }
    }
    public int Selected(bool subtitle) => subtitle && !captions ? -1 : Tracks(subtitle).Selected;
    public void Select(bool subtitle, int track)
    {
        if (track >= 0) Tracks(subtitle).Selected = track;
        if (subtitle) { captions = track >= 0; caption = null; }
    }
    public double Position => player == null ? 0 : player.GetPlayPosition() / 1000.0;
    public async Task<double> Open(string link, CancellationToken ct)
    {
        var current = player = new Player();
        current.Display = new Display(Window.Instance);
        current.SetSource(new MediaUriSource(link));
        current.PlaybackCompleted += (_, __) => { if (current == player) Completed(); };
        await current.PrepareAsync(ct);
        ct.ThrowIfCancellationRequested();
        current.SubtitleUpdated += (_, e) => {
            if (player != current || !captions) return;
            caption = e.Text;
            expires = Position + e.Duration / 1000.0;
        };
        try
        {
            var size = current.StreamInfo.GetVideoProperties().Size;
            Format = $"{size.Width} × {size.Height}   ·   {current.StreamInfo.GetVideoCodec()}";
        }
        catch (Exception) { Format = null; }
        current.ErrorOccurred += (_, __) => { if (current == player) Failed(); };
        return current.StreamInfo.GetDuration() / 1000.0;
    }
    public Task Seek(double seconds, bool exact)
    {
        caption = null;
        return player.SetPlayPositionAsync((int)(seconds * 1000), exact);
    }
    public void Play(bool play) { if (play) player.Start(); else player.Pause(); }
    public void Stop()
    {
        var old = player;
        player = null;
        captions = false;
        caption = null;
        old?.Dispose();
    }
}

sealed class Program : NUIApplication
{
    readonly Dictionary<string,(Layer layer, View view)> views = new Dictionary<string,(Layer,View)>();
    Animation motion;
    AlphaFunction ease;
    long lastInput;
    readonly SamsungDecoder decoder = new SamsungDecoder();
    readonly Dictionary<string,string> keys = new Dictionary<string,string> {
        ["Return"]="OK", ["Enter"]="OK", ["Select"]="OK", ["XF86Back"]="Back", ["BackSpace"]="Back",
        ["Escape"]="Back", ["XF86AudioPlay"]="Start", ["XF86AudioPause"]="Pause", ["XF86AudioPlayPause"]="Play",
        ["XF86AudioStop"]="Back", ["XF86AudioRewind"]="Rewind", ["XF86AudioForward"]="Forward",
        ["XF86AudioFastForward"]="Forward", ["XF86ChannelUp"]="Up", ["XF86ChannelDown"]="Down", ["XF86Home"]="Home"
    };
    App app;
    Tizen.NUI.Timer timer;
    bool stopped;
    public static void Main(string[] args) { using var program = new Program(); program.Run(args); }

    protected override async void OnCreate()
    {
        base.OnCreate();
        ease = new AlphaFunction(AlphaFunction.BuiltinFunctions.EaseOut);
        var window = Window.Instance;
        window.BackgroundColor = Color.Transparent;
        var api = new Api();
        app = new App(api, decoder) { QrDir = Application.Current.DirectoryInfo.Cache };
        if (Preference.Contains("trusted")) app.Device = Preference.Get<string>("trusted");
        app.Trust = device => Preference.Set("trusted", device);
        app.Recall = key => Preference.Contains(key) ? Preference.Get<string>(key) : null;
        app.Remember = (key,data) => Preference.Set(key,data);
        app.Frames = size => new Storyboard(api,size,DecodeFrame);
        app.Redraw = Render;
        app.Exit = Exit;
        decoder.Completed = async () => await app.FinishVideo();
        decoder.Failed = async () => await app.DecoderError();
        window.KeyEvent += async (_, args) => {
            if (args.Key.State != Key.StateType.Down) return;
            var name = args.Key.KeyPressedName;
            await app.Key(keys.TryGetValue(name, out var key) ? key : name);
        };
        timer = new Tizen.NUI.Timer(350);
        timer.Tick += (sender, args) => { _ = app.Tick(); return true; };
        timer.Start();
        await app.Initialize();
    }

    static Task<string> DecodeFrame(byte[] mkv,int width,int height) => Task.Run(async () =>
    {
        if (width <= 0 || height <= 0 || width > 4096 || height > 2304) return null;
        using var metadata = new MetadataExtractor(mkv);
        byte[] rgb = metadata.GetFrameAt(0,false);
        if (rgb == null || rgb.Length != width*height*3) return null;
        // Only a thumbnail crosses into the image cache. Never retain full-resolution frames.
        int w = 384, h = 216;
        var pixels = new byte[w*h*3];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                int a = ((y*height/h)*width+x*width/w)*3, b = (y*w+x)*3;
                pixels[b] = rgb[a]; pixels[b+1] = rgb[a+1]; pixels[b+2] = rgb[a+2];
            }
        using var encoder = new JpegEncoder(85);
        encoder.SetColorSpace(ColorSpace.Rgb888);
        encoder.SetResolution(new Tizen.Multimedia.Size(w,h));
        string path = System.IO.Path.Combine(Application.Current.DirectoryInfo.Cache, "seek-"+Guid.NewGuid()+".jpg");
        using var buffer = new MemoryStream();
        await encoder.EncodeAsync(pixels,buffer);
        File.WriteAllBytes(path,buffer.ToArray());
        return path;
    });

    static View Actor(string kind)
    {
        View view;
        switch (kind)
        {
            case "poster": case "backdrop": case "asset": case "frame": case "logo":
                view = new ImageView(); break;
            case "video": view = new VideoView { Underlay = false, Muted = true }; break;
            case "box": view = new View(); break;
            default: view = new TextLabel { Ellipsis = true, VerticalAlignment = VerticalAlignment.Center }; break;
        }
        view.ParentOrigin = ParentOrigin.TopLeft;
        view.PivotPoint = PivotPoint.TopLeft;
        view.PositionUsesPivotPoint = true;
        return view;
    }

    void Remove(string key)
    {
        View view = views[key].view;
        views.Remove(key);
        if (view is VideoView video) { try { video.Stop(); } catch (Exception) { } }
        Window.Instance.Remove(view);
        view.Dispose();
    }

    void Render()
    {
        if (stopped) return;
        app.SyncPreview();
        var window = Window.Instance;
        float scale = Math.Min(window.WindowSize.Width / 1920f, window.WindowSize.Height / 1080f);
        int Px(int value) => (int)Math.Round(value * scale);
        var scene = app.Draw();
        var keys = new string[scene.Count];
        var keep = new HashSet<string>();
        for (int i = 0; i < scene.Count; i++)
        {
            var s = scene[i];
            keys[i] = s.Kind+":"+(s.Key ?? i.ToString());
            if (!keep.Add(keys[i])) { keys[i] += ":"+i; keep.Add(keys[i]); }
        }
        bool changed = false;
        foreach (var key in views.Keys.Where(k => !keep.Contains(k)).ToArray()) { Remove(key); changed = true; }
        bool animate = app.Page != Screen.Video && scene.Any(s => s.Key != null &&
            (!views.TryGetValue(s.Kind+":"+s.Key,out var before) || before.layer.X != s.X || before.layer.Y != s.Y));
        if (animate)
        {
            motion?.Stop(Animation.EndActions.StopFinal);
            motion?.Dispose();
            var now = DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond;
            motion = now-lastInput < 95 ? null : new Animation(155);
            lastInput = now;
        }
        int index = 0;
        foreach (var s in scene)
        {
            int order = index++;
            string key = keys[order];
            bool create = !views.TryGetValue(key,out var before);
            if (!create && before.layer.Equals(s))
            {
                if (changed) before.view.SiblingOrder = order;
                continue;
            }
            var old = before.layer;
            var view = create ? Actor(s.Kind) : before.view;
            view.Position2D = new Position2D(Px(s.X), Px(s.Y));
            view.Size2D = new Size2D(Px(s.W), Px(s.H));
            view.Opacity = s.Alpha;
            if (create || old.Radius != s.Radius)
            {
                float r = Px(s.Radius);
                view.CornerRadius = new Vector4(r,r,r,r);
            }
            if (view is TextLabel text)
            {
                text.HorizontalAlignment = s.Kind == "center" ? HorizontalAlignment.Center :
                    s.Kind == "right" ? HorizontalAlignment.End : HorizontalAlignment.Begin;
                text.MultiLine = s.H > s.Size*2;
                text.PixelSize = Px(s.Size);
                text.TextColor = s.Ink ? Color.Black : Color.White;
                if (create || s.Bold != old.Bold)
                {
                    var font = new PropertyMap();
                    font.Add("weight",new PropertyValue(s.Bold ? "bold" : "normal"));
                    text.FontStyle = font;
                }
                if (create || old.Value != s.Value) text.Text = s.Value;
            }
            else if (view is ImageView image)
            {
                if (create || old.Value != s.Value || old.W != s.W || old.H != s.H)
                {
                    image.DesiredWidth = Px(s.W);
                    image.DesiredHeight = Px(s.H);
                    image.FittingMode = s.Kind == "asset" ? FittingModeType.Fill : s.Kind == "logo" ?
                        FittingModeType.ShrinkToFit : FittingModeType.ScaleToFill;
                    image.ResourceUrl = s.Kind == "asset" ? System.IO.Path.Combine(Application.Current.DirectoryInfo.Resource,s.Value.Substring(4)+".png") : s.Value;
                }
            }
            else if (view is VideoView video)
            {
                if (create) video.Finished += (_,__) => { if (!stopped && views.TryGetValue(key,out var a) && a.view == video) app.EndPreview(); };
                video.ResourceUrl = s.Value;
                video.Muted = true;
            }
            else view.BackgroundColor = s.Value == "white" ? Color.White : new Color(.039f,.039f,.045f,1);
            if (create) { window.Add(view); changed = true; }
            views[key] = (s,view);
            if (changed || s.Key != null) view.SiblingOrder = order;
            if (view is VideoView movie)
            {
                try { movie.Play(); } catch (Exception) { Remove(key); }
            }
            if (!animate || motion == null || s.Key == null) continue;
            if (!create && (s.X != old.X || s.Y != old.Y))
            {
                view.Position2D = new Position2D(Px(old.X),Px(old.Y));
                motion.AnimateTo(view,"Position",new Position(Px(s.X),Px(s.Y),0),ease);
            }
            if (create && s.Kind == "backdrop")
            {
                view.Opacity = .22f;
                motion.AnimateTo(view,"Opacity",1f,ease);
                if (s.W == 864)
                {
                    view.Size2D = new Size2D(Px(299),Px(s.H));
                    motion.AnimateTo(view,"Size",new Tizen.NUI.Size(Px(s.W),Px(s.H),0),ease);
                }
            }
        }
        if (animate) motion?.Play();
    }

    protected override void OnResume() { base.OnResume(); app?.ResumeApp(); }
    protected override void OnPause() { base.OnPause(); if (app != null) _ = app.Suspend(); }
    protected override void OnTerminate()
    {
        stopped = true;
        app?.StopPairing();
        timer?.Stop();
        timer?.Dispose();
        decoder.Stop();
        motion?.Dispose();
        ease.Dispose();
        foreach (var key in views.Keys.ToArray()) Remove(key);
        base.OnTerminate();
    }
}
