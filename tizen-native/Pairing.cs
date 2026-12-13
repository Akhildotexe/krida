using System;
using System.IO;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using QRCoder;

namespace Krida;

sealed partial class App
{
    public string QrDir;
    public Task PairReady { get; private set; } = Task.CompletedTask;
    string pairCode, pairProof, qrPath, pairMessage;
    int generation;
    bool polling;
    long nextPoll, pairExpires;

    void StartPairing()
    {
        StopPairing();
        if (QrDir == null) return;
        pairMessage = "Getting a code…";
        PairReady = BeginPairing(generation);
    }

    async Task BeginPairing(int current)
    {
        try
        {
            var response = await api.Write("profiles:beginTvLogin", new { profileId = PickerId });
            if (response == null || response.Type == JTokenType.Null) throw new InvalidOperationException();
            var code = (string)response["code"];
            var proof = (string)response["proof"];
            if (current != generation) { await CancelCode(code,proof); return; }
            pairCode = code;
            pairProof = proof;
            using var matrix = QRCodeGenerator.GenerateQrCode(api.PairUrl(code),QRCodeGenerator.ECCLevel.M);
            using var png = new PngByteQRCode(matrix);
            qrPath = Path.Combine(QrDir,"pair-"+Guid.NewGuid()+".png");
            File.WriteAllBytes(qrPath,png.GetGraphic(10));
            pairMessage = null;
            nextPoll = clock.ElapsedMilliseconds + 2000;
            pairExpires = clock.ElapsedMilliseconds + 180000;
        }
        catch
        {
            if (current != generation) return;
            StopPairing();
            pairMessage = "Phone sign-in unavailable";
        }
        Redraw();
    }

    async Task CancelCode(string code, string proof)
    {
        try { await api.Write("profiles:finishTvLogin",new { code,proof,cancel = true }); }
        catch { /* Unreachable requests expire on the server. */ }
    }

    public void StopPairing(bool cancel = true)
    {
        generation++;
        if (cancel && pairCode != null) _ = CancelCode(pairCode,pairProof);
        if (qrPath != null) { try { File.Delete(qrPath); } catch (IOException) {} }
        qrPath = pairCode = pairProof = pairMessage = null;
    }

    async Task PollPairing(long now)
    {
        if (polling || pairCode == null || now < nextPoll) return;
        if (now >= pairExpires) { ExpireCode(); return; }
        int current = generation;
        polling = true;
        nextPoll = now + 2000;
        try
        {
            string status = (string)await api.Call("profiles:tvLoginStatus",new { code = pairCode });
            if (current != generation || busy) return;
            if (status == "expired") { ExpireCode(); return; }
            if (status != "approved") return;
            await Run(async ct => {
                string id = PickerId;
                var result = await api.Write("profiles:finishTvLogin",new { code = pairCode,proof = pairProof,deviceToken = Device });
                if (current != generation || ct.IsCancellationRequested)
                {
                    if (result is JObject stale) await api.Write("profiles:signOut",new { token = (string)stale["token"] });
                    return;
                }
                if (!(result is JObject user)) { ExpireCode(); return; }
                Trusted(user);
                Enter(id,(string)user["token"]);
            });
        }
        catch { /* A transient disconnect must leave manual sign-in available. */ }
        finally { polling = false; }
    }

    void ExpireCode()
    {
        StopPairing(false);
        pairMessage = "Reopen this profile for a new code";
        Redraw();
    }

    void DrawPairing()
    {
        Text("Sign in with your phone",72,178,650,T.Display,1,true,"center");
        if (qrPath != null)
        {
            Image(qrPath,177,282,440,440,kind:"frame");
            Text(pairCode.Substring(0,6).ToUpperInvariant(),72,745,650,49,1,true,"center");
            Text("Scan with your phone camera",60,846,674,31,.86f,false,"center");
            Text("and confirm in Krida.",60,890,674,31,.86f,false,"center");
        }
        else Text(pairMessage ?? "",66,464,662,31,.8f,false,"center");
        Box(770,155,2,776,.15f,true);
    }
}
