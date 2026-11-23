package dev.hashcod.codespace.unlimitedocr;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;

public final class MainActivity extends Activity {
    private static final String MODEL_ROOT = "https://huggingface.co/malwaretracer/Unlimited-OCR-GGUF/resolve/"
            + "9f1ef8469af3059deca51fcf93e453c6da115900/";
    private static final ModelFile MODEL = new ModelFile("unlimited-ocr-Q6_K.gguf", 2613276032L,
            "990158a60025bcd8165407d193ccc4e2fc84d1df2ba76e492873ae0932b4c2c0");
    private static final ModelFile PROJECTOR = new ModelFile("mmproj-unlimited-ocr-f16.gguf", 825245664L,
            "f9984c20c64610002b213d9518305c19d47f00ed0f4574cb7590e1ff98f97bf6");
    private static final int PICK_IMAGE = 1;
    private static final long MB = 1024L * 1024;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Process process;
    private volatile HttpsURLConnection download;
    private volatile boolean closed;
    private volatile boolean cancelled;
    private Uri selectedImage;
    private File models;
    private Button setup, select, recognize, copy, cancel;
    private TextView status, output;
    private ProgressBar progress;
    private boolean busy;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        models = new File(getFilesDir(), "models");
        ScrollView scroll = new ScrollView(this);
        scroll.setClipToPadding(false);
        int inset = dp(24);
        scroll.setPadding(inset, inset, inset, inset);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(
                        android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
                view.setPadding(inset + bars.left, inset + bars.top, inset + bars.right, inset + bars.bottom);
            }
            return insets;
        });
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(panel);
        setContentView(scroll);

        TextView title = addText(panel, "Unlimited-OCR", 29);
        title.setAccessibilityHeading(true);
        addText(panel, "Reconoce texto de imágenes en este dispositivo. La primera configuración descarga 3,44 GB.", 16);
        setup = addButton(panel, "Descargar modelo", () -> runJob("Preparando modelo…", this::installModels));
        select = addButton(panel, "Elegir imagen", this::openPicker);
        recognize = addButton(panel, "Reconocer texto", () -> {
            output.setText("");
            Uri image = selectedImage;
            runJob("Reconociendo texto…", () -> recognize(image));
        });
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        panel.addView(progress);
        cancel = addButton(panel, "Cancelar", () -> {
            status.setText("Cancelando…");
            cancel.setEnabled(false);
            stopJob();
        });
        status = addText(panel, "Elige una imagen para empezar.", 15);
        status.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
        output = addText(panel, "", 17);
        output.setTextIsSelectable(true);
        copy = addButton(panel, "Copiar texto", this::copyText);
        refresh();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView addText(LinearLayout panel, String text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setPadding(0, dp(8), 0, dp(8));
        panel.addView(view);
        return view;
    }

    private Button addButton(LinearLayout panel, String text, Runnable action) {
        Button button = new Button(this);
        button.setText(text);
        button.setOnClickListener(view -> action.run());
        panel.addView(button);
        return button;
    }

    private void openPicker() {
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*")
                .addCategory(Intent.CATEGORY_OPENABLE);
        startActivityForResult(pick, PICK_IMAGE);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_IMAGE && result == RESULT_OK && data != null && data.getData() != null) {
            selectedImage = data.getData();
            output.setText("");
            status.setText(modelReady() ? "Imagen lista para reconocer." : "Imagen elegida. Descarga el modelo para continuar.");
            refresh();
        }
    }

    private void copyText() {
        ClipboardManager clipboard = getSystemService(ClipboardManager.class);
        clipboard.setPrimaryClip(ClipData.newPlainText("Texto reconocido", output.getText()));
        status.setText("Texto copiado.");
    }

    private boolean modelReady() {
        return MODEL.installed(models) && PROJECTOR.installed(models);
    }

    private void refresh() {
        setup.setEnabled(!busy && !modelReady());
        select.setEnabled(!busy);
        recognize.setEnabled(!busy && selectedImage != null && modelReady());
        progress.setVisibility(busy ? android.view.View.VISIBLE : android.view.View.GONE);
        copy.setEnabled(!busy && output.length() > 0);
        cancel.setVisibility(busy ? android.view.View.VISIBLE : android.view.View.GONE);
        cancel.setEnabled(busy && !cancelled);
    }

    private void runJob(String message, Job job) {
        cancelled = false;
        busy = true;
        progress.setIndeterminate(true);
        status.setText(message);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        refresh();
        worker.execute(() -> {
            try {
                String result = job.run();
                post(() -> {
                    if (cancelled) return;
                    if (result != null) output.setText(result);
                    status.setText(result == null ? "Modelo listo. Puedes reconocer texto sin conexión."
                            : result.isEmpty() ? "No se encontró texto legible." : "Reconocimiento completado.");
                });
            } catch (Exception error) {
                post(() -> {
                    if (!cancelled) status.setText(error instanceof UserError ? error.getMessage()
                            : "La operación falló. Comprueba el archivo o la conexión e inténtalo de nuevo.");
                });
            } finally {
                post(() -> {
                    if (cancelled) status.setText("Operación cancelada.");
                    busy = false;
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    refresh();
                });
            }
        });
    }

    private void post(Runnable action) {
        runOnUiThread(() -> { if (!closed) action.run(); });
    }

    private String installModels() throws Exception {
        if (!models.isDirectory() && !models.mkdirs()) throw new IOException("Model directory");
        long required = (MODEL.installed(models) ? 0 : MODEL.size)
                + (PROJECTOR.installed(models) ? 0 : PROJECTOR.size);
        if (models.getUsableSpace() < required + 256 * MB) {
            throw new UserError("Libera al menos 3,7 GB para instalar el modelo.");
        }
        install(MODEL, 0);
        install(PROJECTOR, MODEL.size);
        return null;
    }

    private void install(ModelFile model, long completed) throws Exception {
        if (model.installed(models)) return;
        File destination = new File(models, model.name);
        File partial = new File(models, model.name + ".part");
        HttpsURLConnection connection = (HttpsURLConnection) new URL(MODEL_ROOT + model.name + "?download=true").openConnection();
        download = connection;
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(45000);
        try {
            if (cancelled || connection.getResponseCode() != 200) throw new IOException("Model download");
            if (!"https".equals(connection.getURL().getProtocol())) throw new IOException("Insecure redirect");
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            long written = 0;
            long reported = 0;
            try (InputStream input = connection.getInputStream(); FileOutputStream file = new FileOutputStream(partial)) {
                byte[] buffer = new byte[128 * 1024];
                for (int count; (count = input.read(buffer)) != -1;) {
                    written += count;
                    if (cancelled || written > model.size) throw new IOException("Model size");
                    file.write(buffer, 0, count);
                    sha.update(buffer, 0, count);
                    if (written - reported >= 16 * MB) {
                        reportDownload(completed + written);
                        reported = written;
                    }
                }
            }
            if (written != model.size || !model.sha256.equals(hex(sha.digest()))) {
                throw new UserError("La descarga llegó incompleta o dañada. Inténtalo de nuevo.");
            }
            if (!partial.renameTo(destination)) throw new IOException("Model rename");
            reportDownload(completed + written);
        } finally {
            connection.disconnect();
            download = null;
            partial.delete();
        }
    }

    private void reportDownload(long bytes) {
        int percent = (int) (bytes * 100 / (MODEL.size + PROJECTOR.size));
        post(() -> {
            if (cancelled) return;
            progress.setIndeterminate(false);
            progress.setProgress(percent);
            status.setText("Descargando modelo… " + percent + " %");
        });
    }

    private String recognize(Uri image) throws Exception {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        getSystemService(ActivityManager.class).getMemoryInfo(memory);
        if (memory.totalMem < 4350 * MB || memory.lowMemory) {
            throw new UserError("Memoria insuficiente para ejecutar Unlimited-OCR. Cierra otras apps e inténtalo de nuevo.");
        }
        File picture = File.createTempFile("scan-", ".jpg", getCacheDir());
        File stdout = null;
        File stderr = null;
        try {
            stdout = File.createTempFile("ocr-", ".txt", getCacheDir());
            stderr = File.createTempFile("ocr-error-", ".txt", getCacheDir());
            writeImage(image, picture);
            File nativeDirectory = new File(getApplicationInfo().nativeLibraryDir);
            String threads = Integer.toString(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors())));
            ProcessBuilder builder = new ProcessBuilder(
                    new File(nativeDirectory, "libhashcod-ocr.so").getPath(),
                    "-m", new File(models, MODEL.name).getPath(),
                    "--mmproj", new File(models, PROJECTOR.name).getPath(),
                    "--image", picture.getPath(), "-p", "<__media__>document parsing.",
                    "--chat-template", "deepseek-ocr", "--no-jinja", "--temp", "0",
                    "--flash-attn", "off", "--no-warmup",
                    "-ngl", "0", "-c", "4096", "-n", "1536", "-ctv", "f32", "-t", threads);
            builder.environment().put("LD_LIBRARY_PATH", nativeDirectory.getPath());
            builder.directory(nativeDirectory);
            builder.redirectOutput(stdout);
            builder.redirectError(stderr);
            Process running = builder.start();
            process = running;
            try {
                if (cancelled) throw new IOException("Cancelled");
                if (!running.waitFor(10, TimeUnit.MINUTES)) {
                    throw new UserError("El reconocimiento tardó demasiado. Prueba con un recorte de la imagen.");
                }
                if (running.exitValue() != 0) {
                    throw new UserError("El motor OCR se detuvo. Cierra otras apps o prueba con una imagen más pequeña.");
                }
                return new String(java.nio.file.Files.readAllBytes(stdout.toPath()), StandardCharsets.UTF_8)
                        .replaceAll("<[|]det[|]>[^\\r\\n]*?<[/][|]det[|]>", "").trim();
            } finally {
                if (running.isAlive()) running.destroyForcibly();
                process = null;
            }
        } finally {
            picture.delete();
            if (stdout != null) stdout.delete();
            if (stderr != null) stderr.delete();
        }
    }

    private void writeImage(Uri image, File picture) throws Exception {
        Bitmap bitmap;
        try {
            bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), image),
                    (decoder, info, source) -> {
                        int width = info.getSize().getWidth();
                        int height = info.getSize().getHeight();
                        double scale = Math.min(1, 2000.0 / Math.max(width, height));
                        decoder.setTargetSize(Math.max(1, (int) (width * scale)), Math.max(1, (int) (height * scale)));
                        decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    });
        } catch (IOException | IllegalArgumentException error) {
            throw new UserError("No se pudo leer la imagen. Elige otro archivo.");
        }
        try (FileOutputStream file = new FileOutputStream(picture)) {
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 92, file)) throw new IOException("JPEG");
        } finally {
            bitmap.recycle();
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) text.append(String.format(Locale.ROOT, "%02x", value & 255));
        return text.toString();
    }

    private void stopJob() {
        cancelled = true;
        Process running = process;
        if (running != null) running.destroyForcibly();
        HttpsURLConnection connection = download;
        if (connection != null) new Thread(connection::disconnect).start();
    }

    @Override protected void onDestroy() {
        closed = true;
        stopJob();
        worker.shutdownNow();
        super.onDestroy();
    }

    private interface Job { String run() throws Exception; }

    private static final class UserError extends IOException {
        UserError(String message) { super(message); }
    }

    private static final class ModelFile {
        final String name, sha256;
        final long size;

        ModelFile(String name, long size, String sha256) {
            this.name = name;
            this.size = size;
            this.sha256 = sha256;
        }

        boolean installed(File directory) {
            return new File(directory, name).length() == size;
        }
    }
}
