package tv.krida.app

import android.graphics.Typeface
import android.service.dreams.DreamService
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextClock
import kotlin.random.Random

/**
 * Krida's screensaver on a TV: the time and the date, quiet on Krida's page colour, and nothing else. The clock
 * drifts to a new spot each minute, so no pixel holds the same light for hours. Any key wakes the TV back to where it
 * was. Picked as the TV's screensaver over adb (android/README.md, Krida on a TV).
 */
class Clock : DreamService() {
    private lateinit var face: LinearLayout
    private val drift = Runnable { move() }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = false
        isFullscreen = true
        // Dim, as the TV's own screensavers are: it's there to glance at from the couch.
        isScreenBright = false

        val time = TextClock(this).apply {
            // The TV's own 12 or 24 hour setting, without seconds or AM/PM clutter.
            format12Hour = "h:mm"
            format24Hour = "HH:mm"
            textSize = 96f
            typeface = Typeface.create("sans-serif-thin", Typeface.NORMAL)
            setTextColor(getColor(R.color.clock))
            letterSpacing = -0.02f
            includeFontPadding = false
            gravity = Gravity.CENTER_HORIZONTAL
        }
        val date = TextClock(this).apply {
            format12Hour = "EEEE, d MMMM"
            format24Hour = "EEEE, d MMMM"
            textSize = 22f
            typeface = Typeface.create("sans-serif-light", Typeface.NORMAL)
            setTextColor(getColor(R.color.clockMuted))
            setPadding(0, dp(4), 0, 0)
            gravity = Gravity.CENTER_HORIZONTAL
        }
        face = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            addView(time)
            addView(date)
            alpha = 0f
        }
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.page))
            addView(face, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        })
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        face.post { move() }
    }

    override fun onDreamingStopped() {
        face.removeCallbacks(drift)
        super.onDreamingStopped()
    }

    /** Fades out, moves somewhere else inside the TV's safe area, and fades back in. */
    private fun move() {
        val screen = face.parent as View
        // 48 by 27 dp in from each edge, where a TV never crops.
        val left = dp(48)
        val top = dp(27)
        val roomX = (screen.width - face.width - 2 * left).coerceAtLeast(0)
        val roomY = (screen.height - face.height - 2 * top).coerceAtLeast(0)
        face.animate().alpha(0f).setDuration(if (face.alpha == 0f) 0 else FADE).withEndAction {
            face.translationX = left + Random.nextInt(roomX + 1).toFloat()
            face.translationY = top + Random.nextInt(roomY + 1).toFloat()
            face.animate().alpha(1f).setDuration(FADE).start()
        }.start()
        face.postDelayed(drift, MINUTE)
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private companion object {
        const val FADE = 1200L
        const val MINUTE = 60_000L
    }
}
