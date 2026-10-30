package dev.hashcodcodespace.hashcodcommand

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.text.Editable
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView

/** Web grid order: the 6 core panes are hand-placed two per row (entry.css), then the 32 extras flow on. */
private val CORE_ORDER = listOf("tsx", "java", "javascript", "html", "css", "python")

/** Same as .hatch-code-grid-scroll: two columns of 372px panes, at every width the web supports. */
const val HATCH_COLUMNS = 2
private const val PANE_HEIGHT_DP = 372f
private const val HEADER_HEIGHT_DP = 46f

/**
 * All 38 Hatch panes in the web's 2-column grid. Current code per pane lives in [liveCode] (keyed by
 * pane id), not in the spec itself, so a recycled cell restores the right text instead of someone else's.
 */
class PaneAdapter(
    private val context: Context,
    private val liveCode: MutableMap<String, String>,
    private val onRun: (HatchPaneSpec, String) -> Unit,
    private val onShare: (HatchPaneSpec, String) -> Unit,
    private val onDownload: (HatchPaneSpec, String) -> Unit,
    private val onCopy: (String) -> Unit,
) : RecyclerView.Adapter<PaneAdapter.PaneHolder>() {

    private val panes: List<HatchPaneSpec> = run {
        val core = CORE_ORDER.mapNotNull { id -> HatchPanes.ALL.firstOrNull { it.id == id } }
        core + HatchPanes.ALL.filter { it !in core }
    }

    override fun getItemCount() = panes.size

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) = PaneHolder(buildPaneView(context))

    override fun onBindViewHolder(holder: PaneHolder, position: Int) =
        holder.bind(panes[position], liveCode, onRun, onShare, onDownload, onCopy)

    class PaneHolder(view: View) : RecyclerView.ViewHolder(view) {
        private val icon = view.findViewWithTag<ImageView>("icon")
        private val filenameLabel = view.findViewWithTag<TextView>("filename")
        private val editText = view.findViewWithTag<EditText>("editor")
        private val runButton = view.findViewWithTag<View>("run")
        private val shareButton = view.findViewWithTag<View>("share")
        private val downloadButton = view.findViewWithTag<View>("download")
        private val copyButton = view.findViewWithTag<View>("copy")
        private val copyIcon = view.findViewWithTag<ImageView>("copy-icon")
        private val copyLabel = view.findViewWithTag<TextView>("copy-label")
        private val resetCopy = Runnable { showCopied(false) }
        private var watcher: TextWatcher? = null

        fun bind(
            spec: HatchPaneSpec,
            liveCode: MutableMap<String, String>,
            onRun: (HatchPaneSpec, String) -> Unit,
            onShare: (HatchPaneSpec, String) -> Unit,
            onDownload: (HatchPaneSpec, String) -> Unit,
            onCopy: (String) -> Unit,
        ) {
            val iconRes = HatchIcons.forPane(spec.id)
            icon.visibility = if (iconRes != null) View.VISIBLE else View.GONE
            iconRes?.let(icon::setImageResource)
            filenameLabel.text = spec.filename
            runButton.contentDescription = "Run ${spec.filename}"
            shareButton.contentDescription = "Share ${spec.filename}"
            downloadButton.contentDescription = "Download ${spec.filename}"
            copyButton.contentDescription = "Copy ${spec.filename}"
            showCopied(false)

            watcher?.let { editText.removeTextChangedListener(it) }
            editText.setText(liveCode.getOrPut(spec.id) { spec.code })
            editText.scrollTo(0, 0)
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
            copyButton.setOnClickListener {
                onCopy(liveCode[spec.id] ?: spec.code)
                showCopied(true)
            }
        }

        /** The web's Copy → Copied check for 1.4s, instead of a toast. */
        private fun showCopied(copied: Boolean) {
            copyIcon.setImageResource(if (copied) R.drawable.ic_hatch_check else R.drawable.hatch_action_copy)
            copyLabel.text = if (copied) "Copied" else "Copy"
            copyButton.removeCallbacks(resetCopy)
            if (copied) copyButton.postDelayed(resetCopy, 1400)
        }
    }
}

/** The 1px rgba(15,23,42,.10) rules between grid cells: a top rule from row 2 on, a left rule on column 2. */
class PaneGridDividers(context: Context) : RecyclerView.ItemDecoration() {
    private val paint = Paint().apply { color = HatchTheme.BORDER }
    private val width = maxOf(1, HatchTheme.dp(context, 1f)).toFloat()

    override fun onDrawOver(canvas: Canvas, parent: RecyclerView, state: RecyclerView.State) {
        for (i in 0 until parent.childCount) {
            val child = parent.getChildAt(i)
            val position = parent.getChildAdapterPosition(child)
            if (position == RecyclerView.NO_POSITION) continue
            val left = child.left + child.translationX
            val top = child.top + child.translationY
            if (position >= HATCH_COLUMNS) canvas.drawRect(left, top, child.right + child.translationX, top + width, paint)
            if (position % HATCH_COLUMNS != 0) canvas.drawRect(left, top, left + width, child.bottom + child.translationY, paint)
        }
    }
}

fun hatchGridLayoutManager(context: Context) = GridLayoutManager(context, HATCH_COLUMNS)

/** Built in code (this project has no XML layouts) — mirrors .hatch-code-pane: 46dp header + editor. */
private fun buildPaneView(context: Context): View {
    val compact = HatchTheme.isCompact(context)
    fun dp(v: Float) = HatchTheme.dp(context, v)

    val root = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(HatchTheme.SURFACE)
        layoutParams = RecyclerView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(PANE_HEIGHT_DP))
    }

    val header = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(if (compact) dp(8f) else dp(14f), 0, if (compact) dp(8f) else dp(12f), 0)
        background = headerBackground(context)
    }
    val file = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }
    file.addView(ImageView(context).apply {
        tag = "icon"
        scaleType = ImageView.ScaleType.FIT_CENTER
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }, LinearLayout.LayoutParams(dp(17f), dp(17f)).apply { marginEnd = if (compact) dp(5f) else dp(8f) })
    file.addView(TextView(context).apply {
        tag = "filename"
        textSize = if (compact) 10f else 12f
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setTextColor(HatchTheme.FILE_TEXT)
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
    })
    header.addView(file, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4f) })

    val actions = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }
    actions.addView(iconButton(context, "run", R.drawable.hatch_action_run))
    actions.addView(iconButton(context, "share", R.drawable.hatch_action_share))
    actions.addView(iconButton(context, "download", R.drawable.hatch_action_download))
    actions.addView(copyButton(context, showLabel = !compact))
    header.addView(actions)

    val editText = EditText(context).apply {
        tag = "editor"
        typeface = Typeface.MONOSPACE
        textSize = if (compact) 11f else 12.5f
        setLineSpacing(0f, 1.58f)
        letterSpacing = -0.01f
        gravity = Gravity.TOP or Gravity.START
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI
        isSingleLine = false
        setHorizontallyScrolling(true)
        isVerticalScrollBarEnabled = true
        isHorizontalScrollBarEnabled = false
        background = null
        setBackgroundColor(HatchTheme.SURFACE)
        setTextColor(HatchTheme.TOKEN_DEFAULT)
        highlightColor = HatchTheme.SELECTION
        textCursorDrawable = GradientDrawable().apply {
            setColor(HatchTheme.TEXT)
            setSize(maxOf(2, dp(1.5f)), 0)
        }
        if (compact) setPadding(dp(10f), dp(12f), dp(10f), dp(14f)) else setPadding(dp(18f), dp(16f), dp(18f), dp(18f))
        chainScrollToGrid(this)
    }

    root.addView(header, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(HEADER_HEIGHT_DP)))
    root.addView(editText, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    return root
}

/**
 * Each pane scrolls on its own, like the web's textarea, and hands the gesture back to the grid once
 * it reaches its top/bottom edge — the web's scroll chaining from a pane to .hatch-code-grid-scroll.
 */
@SuppressLint("ClickableViewAccessibility")
private fun chainScrollToGrid(editor: EditText) {
    var lastX = 0f
    var lastY = 0f
    editor.setOnTouchListener { v, event ->
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                lastX = event.x
                lastY = event.y
                v.parent?.requestDisallowInterceptTouchEvent(true)
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = event.x - lastX
                val dy = event.y - lastY
                val keep = if (kotlin.math.abs(dx) > kotlin.math.abs(dy)) v.canScrollHorizontally(if (dx < 0) 1 else -1)
                else v.canScrollVertically(if (dy < 0) 1 else -1)
                v.parent?.requestDisallowInterceptTouchEvent(keep)
                lastX = event.x
                lastY = event.y
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> v.parent?.requestDisallowInterceptTouchEvent(false)
        }
        false
    }
}

/** .hatch-code-header: #f8fafc with a 1px rgba(15,23,42,.08) bottom border. */
private fun headerBackground(context: Context) = LayerDrawable(arrayOf<android.graphics.drawable.Drawable>(
    GradientDrawable().apply { setColor(HatchTheme.HEADER) },
    GradientDrawable().apply { setColor(HatchTheme.BORDER_SOFT) },
)).apply {
    setLayerGravity(1, Gravity.BOTTOM or Gravity.FILL_HORIZONTAL)
    setLayerHeight(1, maxOf(1, HatchTheme.dp(context, 1f)))
}

/** .hatch-code-run/share/download: 28dp square, 14dp slate icon, 7dp-radius pressed pill, 2dp gap. */
private fun iconButton(context: Context, tagName: String, iconRes: Int): ImageView {
    val size = HatchTheme.dp(context, 28f)
    val inset = HatchTheme.dp(context, 7f)
    return ImageView(context).apply {
        tag = tagName
        setImageResource(iconRes)
        scaleType = ImageView.ScaleType.FIT_CENTER
        setPadding(inset, inset, inset, inset)
        background = HatchTheme.actionBackground(context)
        isClickable = true
        isFocusable = true
        layoutParams = LinearLayout.LayoutParams(size, size).apply { marginStart = HatchTheme.dp(context, 2f) }
    }
}

/** .hatch-code-copy: icon + "Copy" label; the label hides under 620dp exactly as the web's media query does. */
private fun copyButton(context: Context, showLabel: Boolean): LinearLayout {
    fun dp(v: Float) = HatchTheme.dp(context, v)
    return LinearLayout(context).apply {
        tag = "copy"
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        setPadding(if (showLabel) dp(8f) else dp(5f), 0, if (showLabel) dp(8f) else dp(5f), 0)
        background = HatchTheme.actionBackground(context)
        isClickable = true
        isFocusable = true
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28f)).apply { marginStart = dp(2f) }
        addView(ImageView(context).apply { tag = "copy-icon" }, LinearLayout.LayoutParams(dp(14f), dp(14f)))
        addView(TextView(context).apply {
            tag = "copy-label"
            textSize = 11f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setTextColor(HatchTheme.ACTION)
            visibility = if (showLabel) View.VISIBLE else View.GONE
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(6f) })
    }
}
