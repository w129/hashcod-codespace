package dev.hashcodcodespace.hashcodcommand

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import java.util.concurrent.Executors

/**
 * All 38 Hatch panes, fully native (no WebView here — see LoginActivity for the one screen that
 * needs one, and hashcod-command-android/README.md for why). Requires a signed-in, Hashcod Pro
 * account, same as the web version's requirePaid() gate on the "Hashcod Command" button.
 */
class MainActivity : AppCompatActivity() {

    private val executor = Executors.newSingleThreadExecutor()
    private val liveCode = mutableMapOf<String, String>()
    private lateinit var content: FrameLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NetworkClient.install()
        NetworkClient.importWebViewCookies()

        content = FrameLayout(this)
        setContentView(content)
        showLoading()

        if (!NetworkClient.hasSessionCookie()) {
            goToLogin()
            return
        }
        checkAccess()
    }

    private fun checkAccess() {
        executor.execute {
            val session = NetworkClient.get("/api/platform-auth?action=session")
            if (!session.optBoolean("signedIn", false)) {
                runOnUiThread { goToLogin() }
                return@execute
            }
            val period = NetworkClient.get("/api/platform-period")
            val tier = period.optJSONObject("subscription")?.optString("tier", "")
            val isPro = tier == "pro"
            runOnUiThread { if (isPro) showPanes() else showNeedsPro() }
        }
    }

    private fun goToLogin() {
        startActivity(Intent(this, LoginActivity::class.java))
        finish()
    }

    private fun showLoading() {
        content.removeAllViews()
        content.addView(ProgressBar(this).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER)
        })
    }

    private fun showNeedsPro() {
        content.removeAllViews()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setPadding(64, 64, 64, 64)
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        }
        box.addView(TextView(this).apply {
            text = "Hashcod Command necesita Hashcod Pro activo en tu cuenta."
            textSize = 15f
            gravity = android.view.Gravity.CENTER
        })
        box.addView(Button(this).apply {
            text = "Activar / Reintentar"
            setOnClickListener { showLoading(); checkAccess() }
        })
        content.addView(box)
    }

    private fun showPanes() {
        content.removeAllViews()
        val recycler = RecyclerView(this).apply {
            layoutManager = LinearLayoutManager(this@MainActivity)
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            adapter = PaneAdapter(
                context = this@MainActivity,
                liveCode = liveCode,
                onRun = ::handleRun,
                onShare = ::handleShare,
                onDownload = ::handleDownload,
                onCopy = ::handleCopy,
            )
        }
        content.addView(recycler)
    }

    private fun handleRun(spec: HatchPaneSpec, code: String) {
        val command = buildRunCommand(spec.lang, spec.filename)
        AlertDialog.Builder(this)
            .setTitle("Ejecutar ${spec.filename}")
            .setMessage(command)
            .setPositiveButton("Copiar comando") { _, _ -> copyToClipboard(command); toast("Comando copiado") }
            .setNegativeButton("Cerrar", null)
            .show()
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

    private fun handleCopy(code: String) {
        copyToClipboard(code)
        toast("Copiado")
    }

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
