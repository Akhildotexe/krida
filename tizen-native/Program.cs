using System;
using System.IO;
using System.Linq;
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
            for (int i = 0; i < names.Length; i++) names[i] = tracks.GetLanguageCode(i) ?? "";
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
    public void Fill(bool fill) =>
        player.DisplaySettings.Mode = fill ? PlayerDisplayMode.CroppedFull : PlayerDisplayMode.LetterBox;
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
    const int Tempo = 190;
    readonly Dictionary<string,(Layer layer, View view)> views = new Dictionary<string,(Layer,View)>();
    // One animation per moving thing, so a redraw for something else (a poster that just arrived)
    // never cuts a glide short.
    readonly Dictionary<string,Animation> gliding = new Dictionary<string,Animation>();
    AlphaFunction ease;
    long lastKey = -1000, keyBefore = -2000;
    readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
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
        // Quick out of the gate, long settle: the same curve the web app's menus use.
        ease = new AlphaFunction(new Vector2(.23f,1f), new Vector2(.32f,1f));
        var window = Window.Instance;
        window.BackgroundColor = Color.Transparent;
        var api = new Api();
        var folders = Application.Current.DirectoryInfo;
        app = new App(api, decoder, folders.Data, folders.Cache) { QrDir = folders.Cache };
        app.Recall = key => Preference.Contains(key) ? Preference.Get<string>(key) : null;
        app.Remember = (key,data) => {
            if (data != null) Preference.Set(key,data);
            else if (Preference.Contains(key)) Preference.Remove(key);
        };
        app.Redraw = Render;
        app.Exit = Exit;
        decoder.Completed = async () => await app.FinishVideo();
        decoder.Failed = async () => await app.DecoderError();
        window.KeyEvent += async (_, args) => {
            if (args.Key.State != Key.StateType.Down) return;
            keyBefore = lastKey;
            lastKey = clock.ElapsedMilliseconds;
            var name = args.Key.KeyPressedName;
            await app.Key(keys.TryGetValue(name, out var key) ? key : name);
        };
        timer = new Tizen.NUI.Timer(350);
        timer.Tick += (sender, args) => { _ = app.Tick(); return true; };
        timer.Start();
        Render();
        await app.Initialize();
    }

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

    void Settle(string key)
    {
        if (!gliding.TryGetValue(key,out var old)) return;
        gliding.Remove(key);
        old.Stop(Animation.EndActions.StopFinal);
        old.Dispose();
    }

    void Remove(string key)
    {
        Settle(key);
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
        foreach (var done in gliding.Where(g => g.Value.State == Animation.States.Stopped).Select(g => g.Key).ToArray())
        {
            gliding[done].Dispose();
            gliding.Remove(done);
        }
        // A held button repeats faster than a glide can finish. Then things jump, so the screen keeps up.
        long now = clock.ElapsedMilliseconds;
        bool quick = lastKey - keyBefore < 140 && now - lastKey < 260;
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
            bool moved = create || old.X != s.X || old.Y != s.Y, sized = create || old.W != s.W || old.H != s.H;
            bool faded = create || old.Alpha != s.Alpha, scaled = create || old.Scale != s.Scale;
            bool glide = s.Key != null && !quick && s.Kind != "video" && (moved || sized || faded || scaled);
            Animation motion = null;
            if (s.Key != null) Settle(key);
            if (glide)
            {
                motion = new Animation(Tempo);
                gliding[key] = motion;
            }
            bool text = view is TextLabel;
            if (create || !glide)
            {
                view.Position2D = new Position2D(Px(s.X), Px(s.Y));
                view.Size2D = new Size2D(Px(s.W), Px(s.H));
                view.Scale = new Vector3(s.Scale,s.Scale,1);
                view.Opacity = glide ? 0 : s.Alpha;
                if (glide)
                {
                    // New on screen: fade in where it belongs. The wide card also opens out of a poster's width.
                    motion.AnimateTo(view,"Opacity",s.Alpha,ease);
                    if (s.Kind == "backdrop" && s.W == 864)
                    {
                        view.Size2D = new Size2D(Px(299),Px(s.H));
                        motion.AnimateTo(view,"Size",new Tizen.NUI.Size(Px(s.W),Px(s.H),0),ease);
                    }
                }
            }
            else
            {
                if (moved) motion.AnimateTo(view,"Position",new Position(Px(s.X),Px(s.Y),0),ease);
                if (sized && !text) motion.AnimateTo(view,"Size",new Tizen.NUI.Size(Px(s.W),Px(s.H),0),ease);
                else if (sized) view.Size2D = new Size2D(Px(s.W), Px(s.H));
                if (faded) motion.AnimateTo(view,"Opacity",s.Alpha,ease);
                if (scaled) motion.AnimateTo(view,"Scale",new Vector3(s.Scale,s.Scale,1),ease);
            }
            if (create || old.Radius != s.Radius)
            {
                float r = Px(s.Radius);
                view.CornerRadius = new Vector4(r,r,r,r);
            }
            if (view is TextLabel label)
            {
                label.HorizontalAlignment = s.Kind == "center" ? HorizontalAlignment.Center :
                    s.Kind == "right" ? HorizontalAlignment.End : HorizontalAlignment.Begin;
                label.MultiLine = s.H > s.Size*2;
                label.PixelSize = Px(s.Size);
                label.TextColor = s.Ink ? Color.Black : Color.White;
                if (create || s.Bold != old.Bold)
                {
                    var font = new PropertyMap();
                    font.Add("weight",new PropertyValue(s.Bold ? "bold" : "normal"));
                    label.FontStyle = font;
                }
                if (create || old.Value != s.Value) label.Text = s.Value;
            }
            else if (view is ImageView image)
            {
                // Decoded once per picture, at a size that also covers the slightly larger card it may grow into.
                if (create || old.Value != s.Value)
                {
                    bool poster = s.Kind == "poster";
                    image.DesiredWidth = Px(poster ? Math.Max(s.W,300) : s.W);
                    image.DesiredHeight = Px(poster ? Math.Max(s.H,450) : s.H);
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
            motion?.Play();
        }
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
        foreach (var key in views.Keys.ToArray()) Remove(key);
        ease.Dispose();
        base.OnTerminate();
    }
}
