package dev.hashcodcodespace.hashcodcommand

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Native take on the web's CodeBlockCommand in the Hatch command bar (code-block-command.css): a
 * rounded box with package-manager tabs, a Copy button and a "$ command" body. A pane's Run button
 * calls [showRun], which adds the "run" tab and jumps to it — the same as the web's forceActive="run".
 * The selected tab is remembered across launches, like the web's localStorage choice.
 */
class CommandBox(context: Context, private val onCopy: (String) -> Unit) : LinearLayout(context) {

    private val prefs = context.getSharedPreferences("hatch", Context.MODE_PRIVATE)
    private val commands = linkedMapOf(
        "shadcn" to "shadcn add button",
        "pnpm" to "pnpm dlx shadcn@latest add button",
        "npm" to "npx shadcn@latest add button",
        "yarn" to "yarn dlx shadcn@latest add button",
        "bun" to "bunx --bun shadcn@latest add button",
    )
    private var active = prefs.getString(PREF_TAB, "shadcn")?.takeIf { it in commands } ?: "shadcn"
    private val tabsRow = LinearLayout(context).apply { orientation = HORIZONTAL }
    private val copyIcon = ImageView(context)
    private val copyLabel = TextView(context)
    private val body = TextView(context)
    private val resetCopy = Runnable { setCopied(false) }

    init {
        orientation = VERTICAL
        background = HatchTheme.rounded(context, HatchTheme.SURFACE, 12f, HatchTheme.BORDER_CBC)
        clipToOutline = true
        elevation = HatchTheme.dp(context, 0.5f).toFloat()

        val header = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = headerBackground(context)
        }
        header.addView(HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            addView(tabsRow)
        }, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        header.addView(buildCopyButton(context))
        addView(header, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        body.apply {
            typeface = Typeface.MONOSPACE
            textSize = 13f
            setTextColor(HatchTheme.TEXT)
            setTextIsSelectable(true)
            setPadding(HatchTheme.dp(context, 16f), HatchTheme.dp(context, 10f), HatchTheme.dp(context, 16f), HatchTheme.dp(context, 10f))
        }
        addView(HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            addView(body)
        }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        render()
    }

    fun showRun(command: String) {
        commands.remove("run")
        val reordered = linkedMapOf("run" to command).apply { putAll(commands) }
        commands.clear()
        commands.putAll(reordered)
        active = "run"
        render()
    }

    private fun select(tab: String) {
        active = tab
        if (tab != "run") prefs.edit().putString(PREF_TAB, tab).apply()
        render()
    }

    private fun render() {
        tabsRow.removeAllViews()
        for (tab in commands.keys) tabsRow.addView(buildTab(context, tab, tab == active))
        val text = SpannableStringBuilder("$ ").apply {
            setSpan(ForegroundColorSpan(HatchTheme.PROMPT), 0, 2, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            append(commands[active].orEmpty())
        }
        body.text = text
    }

    private fun buildTab(context: Context, tab: String, selected: Boolean): LinearLayout {
        val pad = HatchTheme.dp(context, 12f)
        val vpad = HatchTheme.dp(context, 10f)
        return LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, vpad, pad, vpad)
            background = if (selected) underline(context) else null
            isClickable = true
            contentDescription = tab
            setOnClickListener { select(tab) }
            HatchIcons.TAB[tab]?.let { res ->
                addView(ImageView(context).apply {
                    setImageResource(res)
                    alpha = if (selected) 1f else 0.85f
                }, LayoutParams(HatchTheme.dp(context, 14f), HatchTheme.dp(context, 14f)).apply { marginEnd = HatchTheme.dp(context, 6f) })
            }
            addView(TextView(context).apply {
                text = tab
                textSize = 13f
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                setTextColor(if (selected) HatchTheme.TEXT else HatchTheme.TAB_MUTED)
            })
        }
    }

    private fun buildCopyButton(context: Context): LinearLayout {
        val pad = HatchTheme.dp(context, 12f)
        return LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, HatchTheme.dp(context, 10f), pad, HatchTheme.dp(context, 10f))
            background = HatchTheme.actionBackground(context)
            isClickable = true
            contentDescription = "Copy command"
            setOnClickListener {
                onCopy(commands[active].orEmpty())
                setCopied(true)
            }
            addView(copyIcon, LayoutParams(HatchTheme.dp(context, 14f), HatchTheme.dp(context, 14f)).apply { marginEnd = HatchTheme.dp(context, 6f) })
            addView(copyLabel.apply {
                textSize = 12f
                setTextColor(HatchTheme.TAB_MUTED)
            })
            setCopied(false)
        }
    }

    private fun setCopied(copied: Boolean) {
        copyIcon.setImageResource(if (copied) R.drawable.ic_hatch_check else R.drawable.hatch_action_copy)
        copyLabel.text = if (copied) "Copied" else "Copy"
        removeCallbacks(resetCopy)
        if (copied) postDelayed(resetCopy, 1500)
    }

    private companion object {
        const val PREF_TAB = "cbc_tab"

        /** .cbc-header: rgba(15,23,42,.03) fill with a 1px rgba(15,23,42,.12) bottom border. */
        fun headerBackground(context: Context) = LayerDrawable(arrayOf<android.graphics.drawable.Drawable>(
            GradientDrawable().apply { setColor(HatchTheme.BORDER_CBC) },
            GradientDrawable().apply { setColor(HatchTheme.SURFACE) },
            GradientDrawable().apply { setColor(HatchTheme.CBC_HEADER) },
        )).apply {
            val line = maxOf(1, HatchTheme.dp(context, 1f))
            setLayerInset(1, 0, 0, 0, line)
            setLayerInset(2, 0, 0, 0, line)
        }

        /** .cbc-tab[aria-selected="true"]: 2px #111827 bottom border. */
        fun underline(context: Context) = LayerDrawable(arrayOf<android.graphics.drawable.Drawable>(
            GradientDrawable().apply { setColor(HatchTheme.TEXT) },
        )).apply {
            setLayerGravity(0, Gravity.BOTTOM or Gravity.FILL_HORIZONTAL)
            setLayerHeight(0, HatchTheme.dp(context, 2f))
        }
    }
}
