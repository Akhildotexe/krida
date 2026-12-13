using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using QRCoder;

namespace Krida;

sealed partial class App
{
    CancellationTokenSource phone;
    JObject address, answer;
    string roomName, videoKey, reportedState, takeRequest;
    long through, nextReport, takeUntil;
    bool reporting, resumeOnTimeout, listening;
    string shareCode, sharePath, guestName;
    bool guestAllowed;
    long shareUntil;
    Task previousConnection = Task.CompletedTask;

    void NewVideo()
    {
        EndShare();
        videoKey = Guid.NewGuid().ToString("N");
        takeRequest = null;
    }

    void ConnectPhone()
    {
        if (phone != null || api.Token == null || suspended) return;
        var secret = Recall("remote-id");
        if (secret == null)
        {
            secret = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
            Remember("remote-id",secret);
        }
        phone = new CancellationTokenSource();
        previousConnection = Listen(previousConnection,secret,api.Token,phone.Token);
    }

    public void DisconnectPhone()
    {
        phone?.Cancel();
        phone?.Dispose();
        phone = null;
        if (address != null) _ = CloseLink(address);
        address = answer = null;
        listening = false;
        takeRequest = reportedState = null;
        through = nextReport = 0;
        EndShare();
    }

    async Task CloseLink(JObject link)
    {
        try { await api.Write("televisions:report", With(link,new { state=new { page="Closed" }, through=0, close=true })); }
        catch { /* Without reports, phones drop the TV from their list. */ }
    }

    static JObject With(JObject from, object fields)
    {
        var args = (JObject)from.DeepClone();
        args.Merge(JObject.FromObject(fields));
        return args;
    }

    async Task Listen(Task previous, string secret, string token, CancellationToken ct)
    {
        await previous;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (address == null)
                {
                    var opened = (JObject)await api.Write("televisions:open", new { token, secret, name=Recall("room-name") ?? "Samsung TV " + Guid.NewGuid().ToString("N").Substring(0,4).ToUpperInvariant() });
                    var link = JObject.FromObject(new { token, secret, id=opened["id"], run=opened["run"] });
                    if (ct.IsCancellationRequested) { await CloseLink(link); return; }
                    address = link;
                    _ = PhoneLink.Discover((string)opened["beacon"],ct);
                }
                await PhoneLink.Watch(api.SyncUrl,address,Receive,ct);
            }
            catch (Exception) { /* Reconnect without interrupting the physical remote. */ }
            listening = false;
            try { await Task.Delay(2500,ct); } catch (OperationCanceledException) { return; }
        }
    }

    async Task Receive(JObject inbox)
    {
        if (inbox == null) { DisconnectPhone(); return; }
        listening = true;
        var link = address;
        roomName = (string)inbox["name"];
        if (Recall("room-name") != roomName) Remember("room-name",roomName);
        guestName = (string)inbox["guest"];
        guestAllowed = (bool)inbox["allowed"];
        if (shareCode != null || settings) Redraw();
        foreach (var press in inbox["presses"])
        {
            if (address != link) return;
            long seq = (long)press["seq"];
            if (seq <= through) continue;
            through = seq;
            var command = press["command"];
            var kind = (string)command["kind"];
            var request = (string)press["request"];
            bool ok = false;
            try
            {
                if (Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - (long)press["at"]) < 15000 &&
                    (string)press["video"] == CurrentVideo && (!(bool)press["guest"] || guestAllowed))
                    ok = await DoPress(kind,command,request);
            }
            catch { Notify("Couldn’t use the phone remote"); }
            if (address != link) return;
            if (kind == "cast" || kind == "take") answer = JObject.FromObject(new { request, ok });
            nextReport = 0;
            PhoneTick(clock.ElapsedMilliseconds);
        }
    }

    string CurrentVideo => (Page == Screen.Video || Page == Screen.Sources) && player.Room != null && opening == null ? videoKey ?? "" : "";

    async Task<bool> DoPress(string kind, JToken command, string request)
    {
        if (kind == "identify")
        {
            string id = (string)address["id"];
            Notify(roomName + " · " + id.Substring(id.Length-4));
            return true;
        }
        // Approval always requires the physical remote.
        if (busy || shareCode != null || signing || Page == Screen.Profiles) return false;
        if (kind == "key")
        {
            var key = (string)command["key"];
            if (key == "Home")
            {
                if (player.Room != null) ExitPlayer(false);
                rateItem = null;
                Page = Screen.Browse;
            }
            await Key(key);
            return true;
        }
        if (kind == "search" && player.Room == null)
        {
            rateItem = null;
            SwitchTab(1);
            OpenKeyboard(false);
            entry = (string)command["text"];
            QueueSearch(true);
            await ShowResults();
            Redraw();
            return true;
        }
        if (kind == "cast")
        {
            if (player.Room != null) ExitPlayer(false);
            rateItem = null;
            var item = (JObject)command["media"];
            await OpenTitle(item,false);
            media = item;
            resume = (double)command["position"];
            await Play(null,false);
            return Page == Screen.Video && player.Room != null && Time.Playing;
        }
        // An automatic intro skip may still be seeking when the phone asks for the position.
        var current = CurrentVideo;
        for (int i=0; i<60 && Time.Committing; ++i) await Task.Delay(25);
        if (Page != Screen.Video || current != CurrentVideo || Time.Active || Time.Committing) return false;
        if (kind == "finish" && takeRequest != null && takeRequest == (string)command["request"])
        {
            takeRequest = null;
            ExitPlayer(false);
            Redraw();
            return true;
        }
        if (kind == "take")
        {
            if (takeRequest != null) return false;
            takeRequest = request;
            takeUntil = clock.ElapsedMilliseconds + 90000;
            resumeOnTimeout = Time.Playing;
            if (Time.Playing) Time.Toggle();
        }
        else if (kind == "pause" || kind == "seek")
        {
            takeRequest = null;
            if (kind == "pause" && (bool)command["paused"] == Time.Playing) Time.Toggle();
            if (kind == "seek") await Time.Jump(Math.Max(0,Time.Position+(int)command["by"]));
        }
        else return false;
        controlsUntil = clock.ElapsedMilliseconds+3000;
        Redraw();
        return true;
    }

    void PhoneTick(long now)
    {
        if (shareCode != null && (now >= shareUntil || CurrentVideo == "")) EndShare();
        if (takeRequest != null && now >= takeUntil)
        {
            takeRequest = null;
            if (Page == Screen.Video && !Time.Playing && resumeOnTimeout && !Time.Active) Time.Toggle();
        }
        if (address == null || reporting || !listening) return;
        string shape = Stage + CurrentVideo + Time.Playing + through;
        if (reportedState == shape && now < nextReport) return;
        var state = new JObject { ["page"] = char.ToUpperInvariant(Stage[0]) + Stage.Substring(1) };
        if (CurrentVideo != "")
            state["video"] = JObject.FromObject(new {
                id=videoKey, media=player.Media, position=Time.Position, duration=Time.Duration, paused=!Time.Playing
            });
        reportedState = shape;
        nextReport = now + 25000;
        _ = ReportPhone(address, state, answer);
    }

    async Task ReportPhone(JObject link, JObject state, JObject result)
    {
        reporting = true;
        try
        {
            var sent = await api.Write("televisions:report",With(link,new { state, through, result }));
            if (link == address && !(bool)sent) DisconnectPhone();
            if (answer == result) answer = null;
        }
        catch { nextReport = clock.ElapsedMilliseconds + 3000; }
        finally { reporting = false; }
    }

    void EndShare()
    {
        if (sharePath != null) try { File.Delete(sharePath); } catch (IOException) {}
        sharePath = shareCode = guestName = null;
        guestAllowed = false;
    }

    async Task ShareKey(string action)
    {
        var link = address;
        if (link == null || CurrentVideo == "") { Notify("Phone remote unavailable"); return; }
        var video = CurrentVideo;
        try
        {
            var response = await api.Write("televisions:share", With(link,new { action, video }));
            if (address != link || video != CurrentVideo) return;
            string approved = guestName;
            EndShare();
            if (action == "approve") { guestName = approved; guestAllowed = true; }
            settings = false;
            transport = -1;
            if (action != "invite") { Notify(action == "approve" ? "Remote shared" : "Sharing ended"); return; }
            shareCode = (string)response;
            shareUntil = clock.ElapsedMilliseconds+120000;
            if (QrDir == null) return;
            using var matrix = QRCodeGenerator.GenerateQrCode(api.ShareUrl(shareCode),QRCodeGenerator.ECCLevel.M);
            using var png = new PngByteQRCode(matrix);
            sharePath = Path.Combine(QrDir,"remote-"+Guid.NewGuid()+".png");
            File.WriteAllBytes(sharePath,png.GetGraphic(10));
        }
        catch { EndShare(); Notify("Couldn’t share the remote. Try again."); }
    }

    void DrawShare()
    {
        Box(0,0,1920,1080,.8f);
        if (guestName != null)
        {
            Text("Allow "+guestName+" to control playback?",210,380,1500,T.Display,1,true,"center");
            Text("Only for this video. OK to allow, Back to decline.",210,492,1500,T.Body,1,false,"center");
            return;
        }
        Text("Share remote",210,120,1500,T.Display,1,true,"center");
        if (sharePath != null) Image(sharePath,740,246,440,440,kind:"frame");
        Text(shareCode.ToUpperInvariant(),210,715,1500,T.Display,1,true,"center");
        Text("Scan or enter the code in TV remote. Back to cancel.",210,822,1500,T.Body,.9f,false,"center");
    }
}
