package com.harbor.app

import android.content.Context
import android.content.pm.PackageInfo
import android.os.Build
import java.io.File

object HarborFiles {
    const val HOST = "127.0.0.1"
    const val PORT = 5573
    const val SERVER_URL = "http://$HOST:$PORT/"
    const val ENTRY_SCRIPT = "server.mjs"

    /** Private storage for the bundled server files. */
    fun appDir(context: Context): File = File(context.filesDir, "harbor")

    /** Private storage for the PIN hash, connections and other Harbor data. */
    fun dataDir(context: Context): File = File(context.filesDir, "harbor-data")

    private fun homeDir(context: Context): File = File(context.filesDir, "home")

    private fun tmpDir(context: Context): File = File(context.cacheDir, "harbor-tmp")

    /** Copy the bundled Harbor server into private storage on first run or after an app update. */
    fun syncAssets(context: Context): File {
        val app = context.applicationContext
        val target = appDir(app)
        val marker = File(app.filesDir, "harbor-assets.version")
        val stamp = versionStamp(app)
        if (marker.isFile && marker.readText().trim() == stamp && File(target, ENTRY_SCRIPT).isFile) {
            return target
        }
        target.deleteRecursively()
        target.mkdirs()
        copyAssetDir(app, "harbor", target)
        syncSkillAssets(app, target)
        marker.writeText(stamp)
        return target
    }

    /** Environment for the in-process Node runtime. Windows-only helpers stay off. */
    fun nodeEnv(context: Context): Map<String, String> {
        val app = context.applicationContext
        val data = dataDir(app).apply { mkdirs() }
        val home = homeDir(app).apply { mkdirs() }
        val tmp = tmpDir(app).apply { mkdirs() }
        return mapOf(
            "HOME" to home.absolutePath,
            "TMPDIR" to tmp.absolutePath,
            "HARBOR_HOST" to HOST,
            "HARBOR_PORT" to PORT.toString(),
            "HARBOR_DATA_DIR" to data.absolutePath,
            "HARBOR_AUDIO_LEVELS_DISABLED" to "1",
            "HARBOR_DEPS_AUTO_INSTALL" to "0",
            "HARBOR_MCP_AUTO_INSTALL" to "0",
        )
    }

    private fun versionStamp(context: Context): String {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        // lastUpdateTime changes on every install or update, so a new APK always
        // replaces the copied server files, even when versionName stays the same.
        return "${info.versionName}-${versionCode(info)}-${info.lastUpdateTime}"
    }

    @Suppress("DEPRECATION")
    private fun versionCode(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

    /** Copy the bundled Harbor agent skill into HOME without erasing saved state. */
    private fun syncSkillAssets(context: Context, appTarget: File) {
        val source = File(appTarget, "skills/harbor")
        if (!source.isDirectory) return
        val out = File(homeDir(context), ".agents/skills/harbor")
        copyMissingFiles(source, out)
    }

    private fun copyMissingFiles(source: File, out: File) {
        val children = source.listFiles() ?: return
        for (child in children) {
            if (child.isDirectory) {
                copyMissingFiles(child, File(out, child.name))
            } else {
                val dest = File(out, child.name)
                if (dest.isFile && dest.length() == child.length() && dest.lastModified() >= child.lastModified()) continue
                dest.parentFile?.mkdirs()
                child.copyTo(dest, overwrite = true)
            }
        }
    }

    private fun copyAssetDir(context: Context, assetPath: String, out: File) {
        val children = context.assets.list(assetPath)
        if (children == null || children.isEmpty()) {
            out.parentFile?.mkdirs()
            context.assets.open(assetPath).use { input ->
                out.outputStream().use { output -> input.copyTo(output) }
            }
            return
        }
        out.mkdirs()
        for (name in children) {
            copyAssetDir(context, "$assetPath/$name", File(out, name))
        }
    }
}
