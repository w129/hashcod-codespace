package dev.hashcodcodespace.hashcodcommand

import android.content.Context
import android.graphics.Typeface
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.RecyclerView

private const val TYPE_HEADER = 0
private const val TYPE_PANE = 1

sealed class HatchRow {
    data class Header(val title: String) : HatchRow()
    data class Pane(val spec: HatchPaneSpec) : HatchRow()
}

/**
 * All 38 Hatch panes as one scrollable list — same idea as the web's "every pane mounted, scroll
 * past the ones you're not using" (hatch-code-grid-scroll), just as a RecyclerView. Current code
 * per pane lives in [liveCode] (keyed by pane id), not in the spec itself, so a recycled row
 * restores the right text instead of someone else's.
 */
class PaneAdapter(
    private val context: Context,
    private val liveCode: MutableMap<String, String>,
    private val onRun: (HatchPaneSpec, String) -> Unit,
    private val onShare: (HatchPaneSpec, String) -> Unit,
    private val onDownload: (HatchPaneSpec, String) -> Unit,
    private val onCopy: (String) -> Unit,
) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {

    private val rows: List<HatchRow> = buildList {
        val core = HatchPanes.ALL.filter { it.group == "core" }
        val languages = HatchPanes.ALL.filter { it.group == "languages" }
        if (core.isNotEmpty()) { add(HatchRow.Header("Core")); core.forEach { add(HatchRow.Pane(it)) } }
        if (languages.isNotEmpty()) { add(HatchRow.Header("Languages")); languages.forEach { add(HatchRow.Pane(it)) } }
    }

    override fun getItemCount() = rows.size
    override fun getItemViewType(position: Int) = when (rows[position]) {
        is HatchRow.Header -> TYPE_HEADER
        is HatchRow.Pane -> TYPE_PANE
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
        return if (viewType == TYPE_HEADER) HeaderHolder(TextView(context).apply {
            setPadding(32, 32, 32, 12)
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(0xFF6B7280.toInt())
        }) else PaneHolder(buildPaneView(context))
    }

    override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
        when (val row = rows[position]) {
            is HatchRow.Header -> (holder as HeaderHolder).bind(row.title)
            is HatchRow.Pane -> (holder as PaneHolder).bind(row.spec, liveCode, onRun, onShare, onDownload, onCopy)
        }
    }

    class HeaderHolder(private val view: TextView) : RecyclerView.ViewHolder(view) {
        fun bind(title: String) { view.text = title }
    }

    class PaneHolder(private val view: View) : RecyclerView.ViewHolder(view) {
        private val filenameLabel = view.findViewWithTag<TextView>("filename")
        private val editText = view.findViewWithTag<EditText>("editor")
        private val runButton = view.findViewWithTag<ImageButton>("run")
        private val shareButton = view.findViewWithTag<ImageButton>("share")
        private val downloadButton = view.findViewWithTag<ImageButton>("download")
        private val copyButton = view.findViewWithTag<ImageButton>("copy")
        private var watcher: TextWatcher? = null

        fun bind(
            spec: HatchPaneSpec,
            liveCode: MutableMap<String, String>,
            onRun: (HatchPaneSpec, String) -> Unit,
            onShare: (HatchPaneSpec, String) -> Unit,
            onDownload: (HatchPaneSpec, String) -> Unit,
            onCopy: (String) -> Unit,
        ) {
            filenameLabel.text = "${spec.label} · ${spec.filename}"
            watcher?.let { editText.removeTextChangedListener(it) }
            val current = liveCode.getOrPut(spec.id) { spec.code }
            editText.setText(current)
            applyHighlighting(editText.text, spec.lang)
            val newWatcher = object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    if (s == null) return
                    liveCode[spec.id] = s.toString()
                    applyHighlighting(s, spec.lang)
                }
            }
            editText.addTextChangedListener(newWatcher)
            watcher = newWatcher

            runButton.setOnClickListener { onRun(spec, liveCode[spec.id] ?: spec.code) }
            shareButton.setOnClickListener { onShare(spec, liveCode[spec.id] ?: spec.code) }
            downloadButton.setOnClickListener { onDownload(spec, liveCode[spec.id] ?: spec.code) }
            copyButton.setOnClickListener { onCopy(liveCode[spec.id] ?: spec.code) }
        }
    }
}

/** Built in code (this project has no XML layouts) — mirrors .hatch-code-pane's header + editor shape. */
private fun buildPaneView(context: Context): View {
    val root = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(24, 16, 24, 16)
    }

    val header = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }
    val filename = TextView(context).apply {
        tag = "filename"
        textSize = 13f
        setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    }
    header.addView(filename)
    header.addView(iconButton(context, "run", android.R.drawable.ic_media_play))
    header.addView(iconButton(context, "share", android.R.drawable.ic_menu_share))
    header.addView(iconButton(context, "download", R.drawable.ic_download_cloud))
    header.addView(iconButton(context, "copy", android.R.drawable.ic_menu_save))

    val editText = EditText(context).apply {
        tag = "editor"
        typeface = Typeface.MONOSPACE
        textSize = 13f
        gravity = Gravity.TOP or Gravity.START
        isSingleLine = false
        minLines = 6
        maxLines = 60
        setHorizontallyScrolling(true)
        setBackgroundColor(0xFFF8FAFC.toInt())
        setPadding(20, 20, 20, 20)
        setTextColor(0xFF111827.toInt())
    }
    val editorFrame = FrameLayout(context).apply {
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = 8 }
        addView(editText)
    }

    root.addView(header)
    root.addView(editorFrame)
    return root
}

private fun iconButton(context: Context, tagName: String, iconRes: Int): ImageButton {
    return ImageButton(context).apply {
        tag = tagName
        setImageResource(iconRes)
        setBackgroundColor(0x00000000)
        layoutParams = LinearLayout.LayoutParams(88, 88)
        contentDescription = tagName
    }
}
