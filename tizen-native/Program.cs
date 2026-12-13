using System;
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
    readonly List<(Layer layer, View view)> views = new List<(Layer,View)>();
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
        var window = Window.Instance;
        window.BackgroundColor = Color.Transparent;
        app = new App(new Api(), decoder);
        if (Preference.Contains("trusted")) app.Device = Preference.Get<string>("trusted");
        app.Trust = device => Preference.Set("trusted", device);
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

    void Render()
    {
        if (stopped) return;
        var window = Window.Instance;
        float scale = Math.Min(window.WindowSize.Width / 1920f, window.WindowSize.Height / 1080f);
        int Px(int value) => (int)Math.Round(value * scale);
        var scene = app.Draw();
        // Keep native image actors alive across focus moves. Repopulate only a changed page.
        int i = 0;
        foreach (var s in scene)
        {
            if (i < views.Count && views[i].layer.Kind != s.Kind) Trim(i);
            bool create = i == views.Count;
            if (!create && views[i].layer.Equals(s)) { i++; continue; }
            var old = create ? default : views[i].layer;
            View view = create ? s.Kind == "poster" ? new ImageView() : s.Kind == "label" || s.Kind == "caption" || s.Kind == "center" ?
                new TextLabel { Ellipsis = true, VerticalAlignment = VerticalAlignment.Center } : new View() : views[i].view;
            if (create)
            {
                view.ParentOrigin = ParentOrigin.TopLeft;
                view.PivotPoint = PivotPoint.TopLeft;
                view.PositionUsesPivotPoint = true;
            }
            view.Position2D = new Position2D(Px(s.X), Px(s.Y));
            view.Size2D = new Size2D(Px(s.W), Px(s.H));
            view.Opacity = s.Alpha;
            if (view is TextLabel text)
            {
                if (s.Kind == "center") text.HorizontalAlignment = HorizontalAlignment.Center;
                if (s.Kind == "caption")
                {
                    text.MultiLine = true;
                    text.HorizontalAlignment = HorizontalAlignment.Center;
                }
                text.PixelSize = Px(s.Size);
                text.TextColor = Color.White;
                if (create || old.Value != s.Value) text.Text = s.Value;
            }
            else if (view is ImageView image)
            {
                if (create || old.Value != s.Value)
                {
                    image.DesiredWidth = Px(320);
                    image.DesiredHeight = Px(480);
                    image.ResourceUrl = s.Value;
                }
            }
            else view.BackgroundColor = s.Value == "white" ? Color.White : new Color(.039f,.039f,.045f,1);
            if (create) { window.Add(view); views.Add((s,view)); }
            else views[i] = (s,view);
            i++;
        }
        Trim(i);
    }

    void Trim(int count)
    {
        while (views.Count > count)
        {
            var view = views[views.Count-1].view;
            Window.Instance.Remove(view);
            view.Dispose();
            views.RemoveAt(views.Count-1);
        }
    }

    protected override void OnPause() { base.OnPause(); if (app != null) _ = app.Suspend(); }
    protected override void OnTerminate()
    {
        stopped = true;
        timer?.Stop();
        timer?.Dispose();
        decoder.Stop();
        Trim(0);
        base.OnTerminate();
    }
}
