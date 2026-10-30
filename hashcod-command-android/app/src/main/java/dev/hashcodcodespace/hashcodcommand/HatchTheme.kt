package dev.hashcodcodespace.hashcodcommand

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.util.TypedValue

/**
 * Design tokens copied from the web Hatch editor (center-empty-state-build/entry.css and
 * code-block-command.css), so the app reads as the same product as the platform: same light shell,
 * same #f8fafc pane headers, same slate action icons, same GitHub-light token colors.
 */
object HatchTheme {
    const val SURFACE = 0xFFFFFFFF.toInt()          // .hatch-code-shell / editor background
    const val HEADER = 0xFFF8FAFC.toInt()           // .hatch-code-header
    const val BORDER = 0x1A0F172A                   // rgba(15, 23, 42, 0.10)
    const val BORDER_SOFT = 0x140F172A              // rgba(15, 23, 42, 0.08)
    const val BORDER_CBC = 0x1F0F172A               // rgba(15, 23, 42, 0.12)
    const val CBC_HEADER = 0x080F172A               // rgba(15, 23, 42, 0.03)
    const val TEXT = 0xFF111827.toInt()
    const val FILE_TEXT = 0xFF334155.toInt()        // .hatch-code-file
    const val ACTION = 0xFF64748B.toInt()           // .hatch-code-run/share/download/copy
    const val ACTION_PRESSED = 0xFFEEF2F7.toInt()   // :hover background
    const val TAB_MUTED = 0xFF6B7280.toInt()        // .cbc-tab
    const val PROMPT = 0xFF9CA3AF.toInt()           // .cbc-prompt
    const val SELECTION = 0x3D388BFD                // rgba(56, 139, 253, 0.24)

    const val TOKEN_DEFAULT = 0xFF24292F.toInt()
    const val TOKEN_COMMENT = 0xFF6E7781.toInt()
    const val TOKEN_STRING = 0xFF0A3069.toInt()
    const val TOKEN_KEYWORD = 0xFFCF222E.toInt()
    const val TOKEN_TYPE = 0xFF8250DF.toInt()
    const val TOKEN_TAG = 0xFF116329.toInt()
    const val TOKEN_NUMBER = 0xFF0550AE.toInt()

    /** The web switches to its compact header/editor at max-width 620px; same breakpoint here, in dp. */
    fun isCompact(context: Context) = context.resources.configuration.screenWidthDp < 620

    fun dp(context: Context, value: Float): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics).toInt()

    fun rounded(context: Context, color: Int, radiusDp: Float, strokeColor: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(context, radiusDp).toFloat()
            if (strokeColor != null) setStroke(maxOf(1, dp(context, 1f)), strokeColor)
        }

    /** Touch feedback for the 28dp header buttons: the web's #eef2f7 hover pill, as a pressed ripple. */
    fun actionBackground(context: Context): RippleDrawable =
        RippleDrawable(ColorStateList.valueOf(ACTION_PRESSED), null, rounded(context, 0xFF000000.toInt(), 7f))
}
