using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Krida;

// One live Convex query for this TV. HTTP still carries all writes. Losing the socket
// does not repeat a press: the app retains its sequence number through reconnects.
static class PhoneLink
{
    static Task Send(ClientWebSocket socket, object message, CancellationToken ct) =>
        socket.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(message))),
            WebSocketMessageType.Text, true, ct);

    public static async Task Watch(Uri url, JObject address, Func<JObject,Task> receive, CancellationToken ct)
    {
        using var socket = new ClientWebSocket();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(15000);
        await socket.ConnectAsync(url,timeout.Token);
        await Send(socket,new { type="Connect", sessionId=Guid.NewGuid().ToString(), connectionCount=0,
            lastCloseReason="InitialConnect", clientTs=0 },timeout.Token);
        await Send(socket,new { type="ModifyQuerySet", baseVersion=0, newVersion=1,
            modifications=new[] { new { type="Add", queryId=0, udfPath="televisions:inbox", args=new[] { address } } }
        },timeout.Token);
        var bytes = new ArraySegment<byte>(new byte[8192]);
        while (!ct.IsCancellationRequested)
        {
            using var packet = new MemoryStream();
            WebSocketReceiveResult part;
            do {
                timeout.CancelAfter(40000);
                part = await socket.ReceiveAsync(bytes,timeout.Token);
                if (part.MessageType != WebSocketMessageType.Text || packet.Length + part.Count > 512000) return;
                packet.Write(bytes.Array,0,part.Count);
            } while (!part.EndOfMessage);
            timeout.CancelAfter(Timeout.Infinite);
            var msg = JObject.Parse(Encoding.UTF8.GetString(packet.ToArray()));
            if ((string)msg["type"] == "FatalError") return;
            if (!(msg["modifications"] is JArray changes)) continue;
            foreach (var change in changes)
            {
                if ((string)change["type"] == "QueryFailed") return;
                if ((string)change["type"] != "QueryUpdated") continue;
                ct.ThrowIfCancellationRequested();
                await receive(change["value"] as JObject);
            }
        }
    }

    // Only an opaque, per-run identifier crosses the LAN. The phone matches it against
    // its authorized list. Discovery never carries titles, credentials or commands.
    public static async Task Discover(string beacon, CancellationToken ct)
    {
        try
        {
            using var udp = new UdpClient(43692);
            using var stop = ct.Register(udp.Close);
            var response = Encoding.ASCII.GetBytes("krida-tv/1 " + beacon);
            while (!ct.IsCancellationRequested)
            {
                var packet = await udp.ReceiveAsync().ConfigureAwait(false);
                if (packet.Buffer.Length != 43 || !Encoding.ASCII.GetString(packet.Buffer).StartsWith("krida-find ")) continue;
                await udp.SendAsync(response,response.Length,packet.RemoteEndPoint).ConfigureAwait(false);
            }
        }
        catch (Exception) { /* Local discovery is optional on restricted networks. */ }
    }
}
