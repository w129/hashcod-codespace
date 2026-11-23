# Unlimited-OCR for Android

Android 9 or newer on ARM64. The first configuration downloads 3.44 GB of model weights, verified by SHA-256 and stored privately on the phone. Recognition runs in the device's foreground locally with llama.cpp. Input is one image per run. Documents do not go to a server. This package uses Unlimited-OCR v1 with the mainline llama.cpp attention implementation and a 4096-token context.

- Model: Baidu Unlimited-OCR, MIT (Copyright (c) 2026 Baidu), revision `8249d20b2822a7d8a4c22c8d8c9069b5ac36bda3`
- Q6_K and F16 projector conversion: [malwaretracer/Unlimited-OCR-GGUF](https://huggingface.co/malwaretracer/Unlimited-OCR-GGUF), MIT, revision `9f1ef8469af3059deca51fcf93e453c6da115900`
- Android runtime: [llama.cpp b12651](https://github.com/ggml-org/llama.cpp/releases/tag/b12651), MIT

Build with JDK 17, Android platform 35, Build Tools 35.0.1, curl and zip. Supply your private APK signing identity through `OCR_SIGNING_KEYSTORE`, `OCR_SIGNING_ALIAS` and `OCR_SIGNING_PASSWORD`. Retain the same signing key for future upgrades.

```sh
bash tools/unlimited-ocr-android/build.sh apk-downloads/unlimited-ocr.apk
```

For distribution, generate the signed wrapper and verify that the reconstruction is identical:

```sh
python3 tools/unlimited-ocr-android/materialize.py split apk-downloads/unlimited-ocr.apk > tools/unlimited-ocr-android/release.json
python3 tools/unlimited-ocr-android/materialize.py /tmp/Unlimited-OCR.apk
cmp apk-downloads/unlimited-ocr.apk /tmp/Unlimited-OCR.apk
```

Release validation: install the signed APK on a compatible ARM64 phone, download the model, switch to airplane mode, recognize a legible Spanish-language document and copy the result. Also verify the installer download from the hosted platform and local Windows distribution.
