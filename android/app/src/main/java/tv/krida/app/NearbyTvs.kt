package tv.krida.app

import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.util.UUID
import java.util.concurrent.Executors

/** A short, user-initiated LAN check. No device names or addresses go to the page. */
class NearbyTvs {
    private val executor = Executors.newSingleThreadExecutor()
    @Volatile private var scanning = false

    fun scan(found: (String) -> Unit) {
        if (scanning || executor.isShutdown) return
        scanning = true
        executor.execute {
            try {
                DatagramSocket().use { socket ->
                    socket.broadcast = true
                    socket.soTimeout = 450
                    val probe = ("krida-find " + UUID.randomUUID().toString().replace("-", "")).toByteArray()
                    val target = InetAddress.getByName("255.255.255.255")
                    val seen = mutableSetOf<String>()
                    repeat(2) {
                        socket.send(DatagramPacket(probe, probe.size, target, 43692))
                        val until = System.nanoTime() + 500_000_000L
                        while (System.nanoTime() < until) {
                            val packet = DatagramPacket(ByteArray(64), 64)
                            try { socket.receive(packet) } catch (_: SocketTimeoutException) { break }
                            val text = String(packet.data, 0, packet.length, Charsets.US_ASCII)
                            if (text.matches(Regex("krida-tv/1 [a-f0-9]{32}")) && seen.add(text)) found(text.substringAfter(' '))
                        }
                    }
                }
            } catch (_: Exception) {
                // A network may block broadcasts. The regular account picker still works.
            } finally { scanning = false }
        }
    }

    fun close() { executor.shutdownNow() }
}
