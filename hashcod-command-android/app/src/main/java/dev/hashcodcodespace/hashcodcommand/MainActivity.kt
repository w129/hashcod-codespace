package dev.hashcodcodespace.hashcodcommand

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.recyclerview.widget.RecyclerView
import java.util.concurrent.Executors

/**
 * All 38 Hatch panes, fully native (no WebView here — see LoginActivity for the one screen that
 * needs one, and hashcod-command-android/README.md for why). Opens straight into the pane list —
 * no sign-in required: editing, highlighting, Run and Download are all local and need no account.
 * Only Share calls the real API (/api/hatch-share, which needs a signed-in Hashcod Pro account);
 * without a session it just surfaces that endpoint's own error instead of gating the whole app.
 * LoginActivity (NetworkClient.importWebViewCookies) still exists for whenever Share needs it.
 *
 * Layout follows the web Hatch editor (#d5HatchCodeEditor) full-screen: the command bar (8 brand marks
 * + the package-manager command box) on top, then the 2-column pane grid.
 */
class MainActivity : AppCompatActivity() {

    private val executor = Executors.newSingleThreadExecutor()
    private val liveCode = mutableMapOf<String, String>()
    private lateinit var commandBox: CommandBox

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NetworkClient.install()
        NetworkClient.importWebViewCookies()

        // Light shell edge to edge (targetSdk 35 enforces it): white bars with dark icons, content inset.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(HatchTheme.SURFACE)
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        root.addView(buildCommandBar(), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(buildGrid(), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
    }

    /** .hatch-command-bar: brand marks (28dp, 10dp apart; Next.js and Bash on a black badge) + command box. */
    private fun buildCommandBar(): View {
        fun dp(v: Float) = HatchTheme.dp(this, v)
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16f), dp(14f), dp(16f), dp(14f))
            background = android.graphics.drawable.LayerDrawable(arrayOf<android.graphics.drawable.Drawable>(
                android.graphics.drawable.ColorDrawable(HatchTheme.SURFACE),
                android.graphics.drawable.ColorDrawable(HatchTheme.BORDER),
            )).apply {
                setLayerGravity(1, Gravity.BOTTOM or Gravity.FILL_HORIZONTAL)
                setLayerHeight(1, maxOf(1, dp(1f)))
            }
        }
        val icons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        HatchIcons.BAR.forEachIndexed { index, (label, res) ->
            icons.addView(ImageView(this).apply {
                setImageResource(res)
                scaleType = ImageView.ScaleType.FIT_CENTER
                contentDescription = label
                tooltipText = label
            }, LinearLayout.LayoutParams(dp(28f), dp(28f)).apply { if (index > 0) marginStart = dp(10f) })
        }
        bar.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(icons)
        })
        commandBox = CommandBox(this) { copyToClipboard(it) }
        bar.addView(commandBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12f) })
        return bar
    }

    private fun buildGrid(): View {
        return RecyclerView(this).apply {
            layoutManager = hatchGridLayoutManager(this@MainActivity)
            addItemDecoration(PaneGridDividers(this@MainActivity))
            setBackgroundColor(HatchTheme.SURFACE)
            isVerticalScrollBarEnabled = true
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            setItemViewCacheSize(8)
            adapter = PaneAdapter(
                context = this@MainActivity,
                liveCode = liveCode,
                onRun = ::handleRun,
                onShare = ::handleShare,
                onDownload = ::handleDownload,
                onCopy = ::handleCopy,
            )
        }
    }

    /** Same as the web: Run pushes the pane's command into the command bar's "run" tab. */
    private fun handleRun(spec: HatchPaneSpec, code: String) {
        commandBox.showRun(buildRunCommand(spec.lang, spec.filename))
    }

    private fun handleShare(spec: HatchPaneSpec, code: String) {
        val input = EditText(this).apply { setText(slugify(spec.label)) }
        val padded = FrameLayout(this).apply {
            setPadding(48, 24, 48, 0)
            addView(input)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Compartir ${spec.filename}")
            .setView(padded)
            .setPositiveButton("Crear enlace", null)
            .setNegativeButton("Cancelar", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val slug = slugify(input.text.toString())
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                executor.execute {
                    val result = HatchShareClient.create(slug, code, spec.code, spec.lang, spec.filename, spec.label)
                    runOnUiThread {
                        dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                        if (result.ok && result.url != null) {
                            dialog.dismiss()
                            showShareLink(result.url)
                        } else {
                            if (result.code == "subscription_required") toast("Compartir requiere Hashcod Pro.")
                            else toast(result.error ?: "No se pudo crear el enlace.")
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showShareLink(url: String) {
        AlertDialog.Builder(this)
            .setTitle("Enlace creado")
            .setMessage(url)
            .setPositiveButton("Copiar") { _, _ -> copyToClipboard(url); toast("Enlace copiado") }
            .setNegativeButton("Cerrar", null)
            .show()
    }

    private fun handleDownload(spec: HatchPaneSpec, code: String) {
        executor.execute {
            val saved = DownloadHelper.saveToDownloads(contentResolver, spec.filename, code)
            runOnUiThread { toast(if (saved != null) "Guardado en Descargas: $saved" else "No se pudo guardar el archivo.") }
        }
    }

    private fun handleCopy(code: String) = copyToClipboard(code)

    private fun copyToClipboard(text: String) {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("hatch-code", text))
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    private fun slugify(value: String): String {
        val lower = value.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-')
        return (if (lower.isEmpty()) "code" else lower).take(40)
    }
}
