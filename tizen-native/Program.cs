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
    // A glide takes Tempo. While a button is held the presses come faster than that, so it takes QuickTempo.
    const int Tempo = 190, QuickTempo = 120;
    // What a wave changes about a view.
    const int Place = 1, Extent = 2, Fade = 4, Zoom = 8;
    sealed class Wave
    {
        public Animation Motion;
        public readonly Dictionary<string,int> Riders = new Dictionary<string,int>();
    }
    readonly Dictionary<string,(Layer layer, View view)> views = new Dictionary<string,(Layer,View)>();
    // Everything that moves on one redraw rides one animation, a wave. A redraw that changes no place, size or
    // opacity (a poster that just arrived) starts none and stops none. A view that has to move again before its
    // wave is over stops that wave where it is, and the new wave carries on from there with everything the old
    // one was still moving. So quick presses bend a glide towards its new end, and nothing jumps to the old end
    // first.
    readonly Dictionary<string,Wave> riding = new Dictionary<string,Wave>();
    readonly List<Wave> waves = new List<Wave>();
    readonly Dictionary<string,int> loose = new Dictionary<string,int>();
    // The size each cropped picture's view was made with.
    readonly Dictionary<string,(int w,int h)> made = new Dictionary<string,(int,int)>();
    AlphaFunction ease;
    float unit = 1;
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
            // A paragraph starts at the top of its box, so a short one sits where a long one starts.
            default: view = new TextLabel { Ellipsis = true,
                VerticalAlignment = kind == "para" ? VerticalAlignment.Top : VerticalAlignment.Center }; break;
        }
        view.ParentOrigin = ParentOrigin.TopLeft;
        view.PivotPoint = PivotPoint.TopLeft;
        view.PositionUsesPivotPoint = true;
        return view;
    }

    int Px(int value) => (int)Math.Round(value * unit);

    // Stops the wave that carries this view, with every view on it left where the wave had brought it. They are
    // loose until the next wave takes them the rest of the way.
    void Cut(string key)
    {
        if (!riding.TryGetValue(key,out var wave)) return;
        waves.Remove(wave);
        foreach (var rider in wave.Riders) { riding.Remove(rider.Key); loose[rider.Key] = rider.Value; }
        // Cancel keeps every value where the animation had brought it.
        wave.Motion.Stop(Animation.EndActions.Cancel);
        wave.Motion.Dispose();
    }

    static bool Cropped(View view, Layer s) => view is ImageView && s.Kind != "asset" && s.Kind != "frame";

    // A cropped picture (a poster, a backdrop) keeps its first size inside a view that is resized later: row
    // cards and timeline pictures showed that on a TV. So such a view keeps the size it was made with, and
    // reaches a new size by being scaled, which glides like any other move.
    Vector3 Grow(string key, Layer s) => made.TryGetValue(key,out var first) ?
        new Vector3(s.Scale*s.W/first.w,s.Scale*s.H/first.h,1) : new Vector3(s.Scale,s.Scale,1);

    void Aim(Animation motion, View view, string key, Layer s, int what)
    {
        if ((what & Place) != 0) motion.AnimateTo(view,"Position",new Position(Px(s.X),Px(s.Y),0),ease);
        if ((what & Extent) != 0) motion.AnimateTo(view,"Size",new Tizen.NUI.Size(Px(s.W),Px(s.H),0),ease);
        if ((what & Fade) != 0) motion.AnimateTo(view,"Opacity",s.Alpha,ease);
        if ((what & Zoom) != 0) motion.AnimateTo(view,"Scale",Grow(key,s),ease);
    }

    void Remove(string key)
    {
        Cut(key);
        loose.Remove(key);
        View view = views[key].view;
        views.Remove(key);
        made.Remove(key);
        if (view is VideoView video) { try { video.Stop(); } catch (Exception) { } }
        Window.Instance.Remove(view);
        view.Dispose();
    }

    void Render()
    {
        if (stopped) return;
        app.SyncPreview();
        var window = Window.Instance;
        unit = Math.Min(window.WindowSize.Width / 1920f, window.WindowSize.Height / 1080f);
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
        for (int i = waves.Count-1; i >= 0; i--)
        {
            if (waves[i].Motion.State != Animation.States.Stopped) continue;
            foreach (var rider in waves[i].Riders.Keys) riding.Remove(rider);
            waves[i].Motion.Dispose();
            waves.RemoveAt(i);
        }
        foreach (var key in views.Keys.Where(k => !keep.Contains(k)).ToArray()) { Remove(key); changed = true; }
        long now = clock.ElapsedMilliseconds;
        bool quick = lastKey - keyBefore < 140 && now - lastKey < 260;
        Wave wave = null;
        // Puts a view on this redraw's wave, for what changed now and for what a stopped wave still owed it.
        void Ride(string key, View view, Layer s, int what)
        {
            if (loose.TryGetValue(key,out int owed)) { what |= owed; loose.Remove(key); }
            if (what == 0) return;
            wave ??= new Wave { Motion = new Animation(quick ? QuickTempo : Tempo) };
            wave.Riders[key] = what;
            riding[key] = wave;
            Aim(wave.Motion,view,key,s,what);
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
            // A picture is fitted to its view once, when the view is made, and scaled from then on. Another
            // picture of another size, or another shape, gets a view of its own.
            if (!create && made.TryGetValue(key,out var first) && (before.layer.Value != s.Value &&
                (first.w != s.W || first.h != s.H) || Math.Abs(s.W*first.h - s.H*first.w) > .02*s.H*first.w))
            {
                Remove(key);
                create = changed = true;
            }
            var old = before.layer;
            var view = create ? Actor(s.Kind) : before.view;
            bool moved = create || old.X != s.X || old.Y != s.Y, sized = create || old.W != s.W || old.H != s.H;
            bool faded = create || old.Alpha != s.Alpha, scaled = create || old.Scale != s.Scale;
            bool placed = moved || sized || faded || scaled;
            bool glide = s.Key != null && s.Kind != "video" && placed;
            bool text = view is TextLabel, cropped = Cropped(view,s);
            if (create && cropped) made[key] = (s.W,s.H);
            if (create)
            {
                view.Position2D = new Position2D(Px(s.X), Px(s.Y));
                view.Size2D = new Size2D(Px(s.W), Px(s.H));
                view.Scale = Grow(key,s);
                // New on screen: it fades in where it belongs.
                view.Opacity = glide ? 0 : s.Alpha;
                if (glide && s.Alpha > 0) Ride(key,view,s,Fade);
            }
            else if (glide)
            {
                Cut(key);
                if (sized && text) view.Size2D = new Size2D(Px(s.W), Px(s.H));
                // A picture changes size by its scale, words change size at once, the rest glide to it.
                Ride(key,view,s,(moved ? Place : 0) | (sized && !text && !cropped ? Extent : 0) | (faded ? Fade : 0) |
                    (scaled || sized && cropped ? Zoom : 0));
            }
            else if (placed)
            {
                view.Position2D = new Position2D(Px(s.X), Px(s.Y));
                if (!cropped) view.Size2D = new Size2D(Px(s.W), Px(s.H));
                view.Scale = Grow(key,s);
                view.Opacity = s.Alpha;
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
                    // A timeline picture is drawn in its own shape, so it is stretched over its view like the
                    // app's own art: nothing is cropped, and it is decoded at the size the server made it.
                    bool whole = s.Kind == "asset" || s.Kind == "frame";
                    if (s.Kind != "frame")
                    {
                        image.DesiredWidth = Px(poster ? Math.Max(s.W,324) : s.W);
                        image.DesiredHeight = Px(poster ? Math.Max(s.H,486) : s.H);
                    }
                    image.FittingMode = whole ? FittingModeType.Fill : s.Kind == "logo" ?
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
        }
        // What a stopped wave left part of the way and this redraw did not move again still has to arrive.
        foreach (var key in loose.Keys.ToArray()) Ride(key,views[key].view,views[key].layer,0);
        if (wave == null) return;
        waves.Add(wave);
        wave.Motion.Play();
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
