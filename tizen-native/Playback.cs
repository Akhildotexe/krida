using System;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

interface ITracks
{
    string Format { get; }
    /// Language codes as the file names them ("eng", "ja"), empty where a track has none.
    string[] Languages(bool subtitle);
    int Selected(bool subtitle);
    void Select(bool subtitle, int track);
    string Caption { get; }
}

interface IDecoder
{
    Task<double> Open(string link, CancellationToken ct);
    Task Seek(double seconds, bool exact);
    void Play(bool play);
    double Position { get; }
    void Stop();
    /// Fill the screen by cropping the picture's edges, or show all of it with bars.
    void Fill(bool fill);
}

// A preview moves the paused decoder, never the persisted playhead. Serialize hardware
// seeks and coalesce repeats so a late preview cannot override OK or Back.
sealed class Timeline
{
    readonly IDecoder decoder;
    readonly SemaphoreSlim gate = new SemaphoreSlim(1);
    int revision, direction;
    long last, heldSince;
    public double Origin, Target, Duration;
    public bool Active, Playing, Committing;
    public double Position => Active ? Origin : decoder.Position;

    public Timeline(IDecoder decoder) { this.decoder = decoder; }
    public void Toggle()
    {
        decoder.Play(!Playing);
        Playing = !Playing;
    }

    public async Task Move(int sign, long now, bool page = false)
    {
        if (Committing) return;
        if (!Active)
        {
            Origin = Target = decoder.Position;
            if (Playing) decoder.Play(false);
            Active = true;
            direction = 0;
        }
        if (sign != direction || now - last > 370) heldSince = now;
        last = now;
        direction = sign;
        var held = now - heldSince;
        var step = page ? 60 : held < 420 ? 10 : held < 1100 ? 30 : held < 2200 ? 60 : 120;
        Target = Math.Max(0, Math.Min(Duration - 0.1, Target + sign * step));
        var ticket = ++revision;
        await Task.Delay(150);
        await Seek(ticket, Target, false);
    }

    async Task Seek(int ticket, double seconds, bool exact)
    {
        if (ticket != revision) return;
        await gate.WaitAsync();
        try { if (ticket == revision) await decoder.Seek(seconds, exact); }
        finally { gate.Release(); }
    }

    public async Task Jump(double seconds)
    {
        if (Active || Committing) return;
        Committing = true;
        try { await Seek(++revision, Math.Min(Duration, seconds), true); }
        finally { Committing = false; }
    }

    public async Task Finish(bool accept)
    {
        if (!Active || Committing) return;
        Committing = true;
        var ticket = ++revision;
        try
        {
            await Seek(ticket, accept ? Target : Origin, true);
            if (ticket != revision) return;
            Active = false;
            if (accept) Playing = true;
            if (Playing) decoder.Play(true);
        }
        finally { Committing = false; }
    }

    public void Close()
    {
        revision++;
        Playing = Active = Committing = false;
        decoder.Stop();
    }
}

sealed class Playback
{
    readonly Api api;
    readonly IDecoder decoder;
    public readonly Timeline Time;
    public ITracks Tracks => decoder as ITracks;
    public string Room, Mode;
    public Action Opened;
    public JObject Media;
    public JToken Stream;
    public Playback(Api api, IDecoder decoder)
    {
        this.api = api;
        this.decoder = decoder;
        Time = new Timeline(decoder);
    }

    // Samsung's player keeps listening to the token it is opened with, and throws when a cancel reaches it after
    // the opening is over. The request's own token is cancelled by the next press that starts something, so the
    // player gets a token that lives only as long as the opening.
    async Task<double> Open(string link, CancellationToken ct)
    {
        using var opening = CancellationTokenSource.CreateLinkedTokenSource(ct);
        return await decoder.Open(link, opening.Token);
    }

    public string Error;
    public async Task Start(JObject media, double startAt, JToken source, CancellationToken ct, Action<string> status = null)
    {
        Media = media;
        Error = null;
        var roomId = (string)await api.Write("rooms:create", new {
            media, startAt, sourceIndex = source?["index"], sourceKey = source?["key"], screen = "hdr", avplay = true
        });
        if (ct.IsCancellationRequested)
        {
            await api.Write("rooms:leave", new { roomId });
            return;
        }
        Room = roomId;
        string step = null;
        // Checked often at first: a copy that's already on TorBox is ready within a second.
        for (var i = 0; i < 140; i++)
        {
            var room = await api.Call("rooms:get", new { roomId }, "query", ct);
            ct.ThrowIfCancellationRequested();
            if ((string)room["status"] == "error") { Error = (string)room["error"]; break; }
            if ((string)room["status"] != "ready")
            {
                string now = (string)(room["stepNote"] ?? room["step"]);
                if (now != null && now != step) status?.Invoke(step = now);
                await Task.Delay(i < 30 ? 250 : 750, ct);
                continue;
            }
            Stream = room["stream"];
            var streamId = (string)Stream["_id"];
            status?.Invoke("Starting playback");
            try
            {
                var link = await api.Original(streamId, ct);
                ct.ThrowIfCancellationRequested();
                if (link == null) throw new InvalidOperationException();
                Mode = "Original file";
                Time.Duration = await Open(link, ct);
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                decoder.Stop();
                Mode = "Converted stream";
                Time.Duration = await Open(api.Converted(streamId), ct);
            }
            ct.ThrowIfCancellationRequested();
            if (Time.Duration <= 0) Time.Duration = (double?)Stream["duration"] ?? 0;
            // The file is open and nothing has played yet: the moment to choose its audio and subtitles.
            Opened?.Invoke();
            if (startAt > 0 && startAt < Time.Duration) await decoder.Seek(startAt, true);
            ct.ThrowIfCancellationRequested();
            Time.Toggle();
            return;
        }
        throw new InvalidOperationException(Error ?? "No playable source");
    }

    public async Task Save(bool final)
    {
        if (Room == null || Time.Duration <= 0 || Time.Active) return;
        var position = Time.Position;
        var roomId = Room;
        await api.Write("progress:save", new { media = Media, position, duration = Time.Duration, final });
        if (!final && roomId == Room)
            await api.Write("rooms:heartbeat", new { roomId, position, watching = true, avplay = true, screen = "hdr" });
    }

    public async Task Close()
    {
        var roomId = Room;
        Room = null;
        Time.Close();
        Time.Duration = 0;
        Stream = null;
        if (roomId != null) await api.Write("rooms:leave", new { roomId });
    }
}
