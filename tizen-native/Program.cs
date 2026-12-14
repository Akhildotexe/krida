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
    // What a wave changes about a view.
    const int Place = 1, Extent = 2, Fade = 4, Zoom = 8;
    sealed class Wave
    {
        public Animation Motion;
        public readonly Dictionary<string,int> Riders = new Dictionary<string,int>();
    }
    // A view on its way: when it set off, how long it takes, the speed it set off at, and its two ends.
    struct Flight { public long Began; public int Span; public float Speed, FromX, FromY, ToX, ToY; }
    // What a screen left behind, dissolving over the next one until Ends.
    sealed class Leaving
    {
        public Animation Motion;
        public long Ends;
        public readonly List<View> Views = new List<View>();
    }
    readonly Dictionary<string,(Layer layer, View view)> views = new Dictionary<string,(Layer,View)>();
    // Everything that moves on one redraw rides one animation, a wave. A redraw that changes no place, size or
    // opacity (a poster that just arrived) starts none and stops none. A view that has to move again before its
    // wave is over stops that wave where it is, and the new wave carries on from there with everything the old
    // one was still moving, each at the speed it had (Motion.Carry). So quick presses and a held button read as
    // one movement: nothing jumps to the old end first, and nothing stops and starts again.
    readonly Dictionary<string,Wave> riding = new Dictionary<string,Wave>();
    readonly List<Wave> waves = new List<Wave>();
    readonly Dictionary<string,int> loose = new Dictionary<string,int>();
    readonly Dictionary<string,Flight> flights = new Dictionary<string,Flight>();
    readonly List<Leaving> exits = new List<Leaving>();
    // The size each cropped picture's view was made with.
    readonly Dictionary<string,(int w,int h)> made = new Dictionary<string,(int,int)>();
    // One curve per starting speed, in eighths.
    readonly Dictionary<int,AlphaFunction> curves = new Dictionary<int,AlphaFunction>();
    readonly Motion.RowSlide rows = new Motion.RowSlide();
    AlphaFunction appear, vanish, rowEase;
    // The screen on show, and how many there have been.
    string stage;
    int turn;
    // How long redraws take on this TV, and how soon after a press its redraw is done.
    readonly List<int> spent = new List<int>(), answered = new List<int>();
    string slowest;
    int worst = -1;
    float unit = 1;
    long pressed = -1;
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
        appear = new AlphaFunction(AlphaFunction.BuiltinFunctions.EaseOutSine);
        vanish = new AlphaFunction(AlphaFunction.BuiltinFunctions.EaseInSine);
        rowEase = new AlphaFunction(new Vector2(.23f,1f), new Vector2(.32f,1f));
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
            pressed = clock.ElapsedMilliseconds;
            var name = args.Key.KeyPressedName;
            await app.Key(keys.TryGetValue(name, out var key) ? key : name);
        };
        timer = new Tizen.NUI.Timer(350);
        timer.Tick += (sender, args) => { Sweep(clock.ElapsedMilliseconds); _ = app.Tick(); return true; };
        timer.Start();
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

    // The curve for a move that sets off at this speed (Motion has the family).
    AlphaFunction Curve(int eighths)
    {
        if (!curves.TryGetValue(eighths,out var curve))
            curves[eighths] = curve = new AlphaFunction(new Vector2(Motion.Lead,eighths/8f*Motion.Lead), new Vector2(Motion.Tail(eighths/8f),1f));
        return curve;
    }

    // A move takes its span of the wave. Opacity takes Dissolve whatever else the view is doing.
    void Aim(Animation motion, View view, string key, Layer s, int what, AlphaFunction curve, int span)
    {
        void To(string property, object value)
        {
            if (span >= Motion.Travel) motion.AnimateTo(view,property,value,curve);
            else motion.AnimateTo(view,property,value,0,span,curve);
        }
        if ((what & Place) != 0) To("Position",new Position(Px(s.X),Px(s.Y),0));
        if ((what & Extent) != 0) To("Size",new Tizen.NUI.Size(Px(s.W),Px(s.H),0));
        if ((what & Zoom) != 0) To("Scale",Grow(key,s));
        if ((what & Fade) != 0) motion.AnimateTo(view,"Opacity",s.Alpha,0,Motion.Dissolve,appear);
    }

    // Takes a view off the screen: at once, or left with "exit" to dissolve where it is.
    void Remove(string key, Leaving exit = null)
    {
        Cut(key);
        loose.Remove(key);
        flights.Remove(key);
        View view = views[key].view;
        views.Remove(key);
        made.Remove(key);
        if (exit != null)
        {
            exit.Views.Add(view);
            exit.Motion.AnimateTo(view,"Opacity",0f,vanish);
            return;
        }
        if (view is VideoView video) { try { video.Stop(); } catch (Exception) { } }
        Window.Instance.Remove(view);
        view.Dispose();
    }

    // Throws away what has finished dissolving.
    void Sweep(long now)
    {
        if (stopped) return;
        for (int i = exits.Count-1; i >= 0; i--)
        {
            var exit = exits[i];
            if (now < exit.Ends) continue;
            exit.Motion.Stop();
            exit.Motion.Dispose();
            foreach (var view in exit.Views) { Window.Instance.Remove(view); view.Dispose(); }
            exits.RemoveAt(i);
        }
    }

    void Render()
    {
        if (stopped) return;
        long began = clock.ElapsedMilliseconds;
        Paint(began);
        if (spent.Count >= 3000) return;
        // The numbers behind "does it feel quick on this TV": sent once, after the app has been used a while.
        long now = clock.ElapsedMilliseconds;
        int cost = (int)(now-began);
        if (cost > worst) { worst = cost; slowest = stage; }
        spent.Add(cost);
        if (pressed >= 0 && now-pressed < 400) answered.Add((int)(now-pressed));
        pressed = -1;
        if ((spent.Count != 300 && spent.Count != 3000) || answered.Count == 0) return;
        spent.Sort();
        answered.Sort();
        app.Note("Redraws, the first " + spent.Count, $"median {spent[spent.Count/2]} ms, slowest {spent.Last()} ms on {slowest}. " +
            $"A press is drawn in {answered[answered.Count/2]} ms (median of {answered.Count}), {answered.Last()} ms at most");
    }

    void Paint(long now)
    {
        app.SyncPreview();
        var window = Window.Instance;
        unit = Math.Min(window.WindowSize.Width / 1920f, window.WindowSize.Height / 1080f);
        var scene = app.Draw();
        var slide = rows.Next(app,now);
        // Another screen: what only the old one had is left to dissolve over the new one, which is whole from
        // its first frame.
        string next = app.Stage;
        bool turned = stage != null && next != stage;
        if (next != stage) { stage = next; turn++; }
        var keys = new string[scene.Count];
        var keep = new HashSet<string>();
        for (int i = 0; i < scene.Count; i++)
        {
            var s = scene[i];
            // A layer without a key is its place in its screen's list, so no screen takes over another's views.
            keys[i] = s.Kind+":"+(s.Key ?? "#"+turn+":"+i);
            if (!keep.Add(keys[i])) { keys[i] += ":"+i; keep.Add(keys[i]); }
        }
        bool changed = false;
        Sweep(now);
        for (int i = waves.Count-1; i >= 0; i--)
        {
            if (waves[i].Motion.State != Animation.States.Stopped) continue;
            foreach (var rider in waves[i].Riders.Keys) { riding.Remove(rider); flights.Remove(rider); }
            waves[i].Motion.Dispose();
            waves.RemoveAt(i);
        }
        Leaving exit = null;
        foreach (var key in views.Keys.Where(k => !keep.Contains(k)).ToArray())
        {
            var (layer,view) = views[key];
            // What is left dissolves on top of the new screen. A note is on top of its screen anyway, so it
            // dissolves too; anything else that leaves within a screen may be under other things, and goes at once.
            bool dissolve = (turned && !slide.Tab || layer.Key?.StartsWith("note") == true) && layer.Alpha > 0 && !(view is VideoView);
            if (dissolve && exit == null) exit = new Leaving { Motion = new Animation(Motion.Leave), Ends = now + Motion.Leave + 100 };
            Remove(key,dissolve ? exit : null);
            changed = true;
        }
        if (exit != null) { exits.Add(exit); exit.Motion.Play(); }
        Wave wave = null;
        // Puts a view on this redraw's wave, for what changed now and for what a stopped wave still owed it.
        void Ride(string key, View view, Layer s, int what, float fromX, float fromY)
        {
            if (loose.TryGetValue(key,out int owed)) { what |= owed; loose.Remove(key); }
            if (what == 0) return;
            wave ??= new Wave { Motion = new Animation(Motion.Travel) };
            wave.Riders[key] = what;
            riding[key] = wave;
            float speed = 0;
            // Still on its way from the last press: it carries on at the speed it had.
            if (flights.TryGetValue(key,out var was))
            {
                double moment = (now-was.Began)/(double)was.Span;
                speed = (what & Place) != 0 ?
                    Motion.Carry(was.Speed,moment,was.FromX,was.FromY,was.ToX,was.ToY,s.X,s.Y,out fromX,out fromY) :
                    Motion.Carry(was.Speed,moment);
            }
            int eighths = (int)Math.Round(speed*8), span = s.Mark ? Motion.Step : Motion.Travel;
            flights[key] = new Flight { Began = now, Span = span, Speed = eighths/8f, FromX = fromX, FromY = fromY, ToX = s.X, ToY = s.Y };
            Aim(wave.Motion,view,key,s,what,Curve(eighths),span);
        }
        int index = 0;
        foreach (var s in scene)
        {
            int order = index++;
            string key = keys[order];
            // The still part of a slide keeps its place: what is in it changes where it is.
            bool still = order >= slide.StillStart && order < slide.StillEnd;
            bool moving = !still && order >= slide.Start && order < slide.End;
            // The label changes ink immediately. Its white pill must arrive on the same frame.
            bool snap = moving || still || (slide.Span > 0 && (s.Key == "navpill" || s.Key == "librail"));
            bool create = !views.TryGetValue(key,out var before);
            if (!create && !moving && before.layer.Equals(s))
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
            if (snap)
            {
                // Clear interrupted moves before placing the incoming group, including hidden neighbours.
                Cut(key);
                loose.Remove(key);
                flights.Remove(key);
                if (create || !cropped) view.Size2D = new Size2D(Px(s.W), Px(s.H));
                view.Scale = Grow(key,s);
                bool enter = moving && s.Alpha > 0;
                view.Position2D = new Position2D(Px(s.X + (enter ? slide.X : 0)),Px(s.Y + (enter ? slide.Y : 0)));
                // A soft slide: in its still part the new picture is there at once, under the old one, and the old
                // one fades out over it, so one picture becomes the other with no gap. What lies over the pictures
                // (a logo) fades in as the old one fades out. Outside it, what arrives in place fades in; what
                // arrives from a side is whole from its first frame, or the screen would dim on every press.
                bool travels = enter && (slide.X != 0 || slide.Y != 0);
                bool leaving = still && slide.Soft && !create && s.Alpha < old.Alpha;
                bool arriving = slide.Soft && (still ? s.Alpha > old.Alpha && s.Kind != "backdrop" : enter && !travels);
                if (arriving) view.Opacity = still ? old.Alpha : 0;
                else if (!leaving) view.Opacity = s.Alpha;
                if (travels || arriving || leaving)
                {
                    wave ??= new Wave { Motion = new Animation(Motion.Travel) };
                    wave.Riders[key] = (travels ? Place : 0) | (arriving || leaving ? Fade : 0);
                    riding[key] = wave;
                    if (travels) wave.Motion.AnimateTo(view,"Position",new Position(Px(s.X),Px(s.Y),0),0,slide.Span,rowEase);
                    if (arriving || leaving) wave.Motion.AnimateTo(view,"Opacity",s.Alpha,0,Motion.Dissolve,appear);
                }
            }
            else if (create)
            {
                // New on screen: it fades in where it belongs. A note also comes in from its edge of the screen.
                int startY = glide && s.Key.StartsWith("note") ? s.Y + (s.Y < 540 ? -12 : 12) : s.Y;
                view.Position2D = new Position2D(Px(s.X), Px(startY));
                view.Size2D = new Size2D(Px(s.W), Px(s.H));
                view.Scale = Grow(key,s);
                view.Opacity = glide ? 0 : s.Alpha;
                if (glide && s.Alpha > 0) Ride(key,view,s,startY == s.Y ? Fade : Fade | Place,s.X,startY);
            }
            else if (glide)
            {
                Cut(key);
                if (sized && text) view.Size2D = new Size2D(Px(s.W), Px(s.H));
                // A picture changes size by its scale, words change size at once, the rest glide to it.
                Ride(key,view,s,(moved ? Place : 0) | (sized && !text && !cropped ? Extent : 0) | (faded ? Fade : 0) |
                    (scaled || sized && cropped ? Zoom : 0),old.X,old.Y);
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
        foreach (var key in loose.Keys.ToArray())
        {
            var (layer,view) = views[key];
            Ride(key,view,layer,0,layer.X,layer.Y);
        }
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
        app?.DisconnectPhone();
        timer?.Stop();
        timer?.Dispose();
        decoder.Stop();
        foreach (var key in views.Keys.ToArray()) Remove(key);
        foreach (var exit in exits)
        {
            exit.Motion.Dispose();
            foreach (var view in exit.Views) view.Dispose();
        }
        foreach (var curve in curves.Values) curve.Dispose();
        appear.Dispose();
        vanish.Dispose();
        rowEase.Dispose();
        base.OnTerminate();
    }
}
