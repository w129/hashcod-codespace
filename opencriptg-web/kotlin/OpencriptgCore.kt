@file:JvmName("OpencriptgCore")
package dev.hashcod.opencriptg

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Kotlin/JVM cryptographic companion. Compiles with JDK 21 and the Kotlin compiler,
 * without third-party cryptographic implementations. All randomness is SecureRandom.
 * This engine is called by the Windows launcher when Java is available; the Go
 * host implements compatible offline operations when Java isn't installed.
 */
object OpencriptgCrypto {
    private val random = SecureRandom()
    fun sha256(data: String): String = digest("SHA-256", data)
    fun sha512(data: String): String = digest("SHA-512", data)
    private fun digest(algorithm: String, data: String): String =
        MessageDigest.getInstance(algorithm).digest(data.toByteArray(StandardCharsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    fun token(bytes: Int): String {
        require(bytes in 8..256) { "Longitud permitida: 8 a 256 bytes" }
        val buf = ByteArray(bytes)
        random.nextBytes(buf)
        return buf.joinToString("") { "%02x".format(it) }
    }

    fun hmacSha256(key: ByteArray, message: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(message)
    }

    fun aesGcmRoundtrip(message: String): Boolean {
        val key = ByteArray(32).also(random::nextBytes)
        val nonce = ByteArray(12).also(random::nextBytes)
        val encrypt = Cipher.getInstance("AES/GCM/NoPadding")
        val secret = SecretKeySpec(key, "AES")
        encrypt.init(Cipher.ENCRYPT_MODE, secret, GCMParameterSpec(128, nonce))
        val ciphertext = encrypt.doFinal(message.toByteArray(StandardCharsets.UTF_8))
        val decrypt = Cipher.getInstance("AES/GCM/NoPadding")
        decrypt.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(128, nonce))
        return String(decrypt.doFinal(ciphertext), StandardCharsets.UTF_8) == message
    }

    fun ed25519Test(): Boolean {
        val generator = KeyPairGenerator.getInstance("Ed25519")
        val pair = generator.generateKeyPair()
        val message = "OpencriptG".toByteArray(StandardCharsets.UTF_8)
        val signer = Signature.getInstance("Ed25519")
        signer.initSign(pair.private, random)
        signer.update(message)
        val signature = signer.sign()
        val verifier = Signature.getInstance("Ed25519")
        verifier.initVerify(pair.public)
        verifier.update(message)
        return verifier.verify(signature)
    }

    fun selftest(): String {
        check(sha256("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        check(aesGcmRoundtrip("OpencriptG"))
        check(ed25519Test())
        val mac = hmacSha256("key".toByteArray(), "message".toByteArray())
        check(mac.size == 32)
        return "Kotlin/JVM: SHA-256 + AES-GCM + Ed25519 + HMAC-SHA256 OK"
    }
}

fun main(args: Array<String>) {
    try {
        val output = when(args.firstOrNull()) {
            "sha256" -> OpencriptgCrypto.sha256(args.drop(1).joinToString(" "))
            "sha512" -> OpencriptgCrypto.sha512(args.drop(1).joinToString(" "))
            "token" -> OpencriptgCrypto.token(args.getOrNull(1)?.toIntOrNull() ?: 32)
            "uuid" -> UUID.randomUUID().toString()
            "selftest" -> OpencriptgCrypto.selftest()
            "aes-test" -> OpencriptgCrypto.aesGcmRoundtrip("OpencriptG").toString()
            "ed25519-test" -> OpencriptgCrypto.ed25519Test().toString()
            else -> "ERROR: Usa sha256, sha512, token, uuid, selftest, aes-test, ed25519-test"
        }
        println(output)
    } catch(e: Exception) {
        System.err.println("Kotlin error: " + (e.message ?: e.javaClass.simpleName))
        kotlin.system.exitProcess(2)
    }
}
