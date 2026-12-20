package com.harbor.app

import android.content.Context
import org.fellow99.nodebridge.NodeRuntime
import org.fellow99.nodebridge.NodeRuntimeOptions
import org.fellow99.nodebridge.NodeState
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

object HarborRuntime {
    private val startOnce = AtomicBoolean(false)

    @Volatile
    var startError: String? = null
        private set

    fun runtime(context: Context): NodeRuntime = NodeRuntime.getInstance(context.applicationContext)

    /** Start the Harbor server once in this app process. node::Start can run only once per process. */
    fun ensureStarted(context: Context) {
        val app = context.applicationContext
        if (!startOnce.compareAndSet(false, true)) return
        try {
            val root = HarborFiles.syncAssets(app)
            val options = NodeRuntimeOptions(
                entry = "bootstrap.js",
                appEntry = File(root, HarborFiles.ENTRY_SCRIPT).absolutePath,
                env = HarborFiles.nodeEnv(app),
                cwd = root.absolutePath,
            )
            val result = runtime(app).start(options)
            if (!result.ok) {
                startError = result.message ?: "Node start failed (${result.state})"
            }
        } catch (t: Throwable) {
            startError = "${t.javaClass.simpleName}: ${t.message}"
        }
    }

    fun failureText(state: NodeState?): String {
        val parts = mutableListOf<String>()
        when (state) {
            is NodeState.Failed -> parts.add("Node failed at ${state.stage}: ${state.message}")
            is NodeState.Exited -> parts.add("Node exited with code ${state.code}.")
            else -> {}
        }
        startError?.let { message -> if (parts.none { it.contains(message) }) parts.add(message) }
        return parts.joinToString("\n")
    }

    fun logsText(context: Context, maxLines: Int = 80): String {
        val rt = runtime(context)
        val entries = runCatching { rt.logs(maxLines) }.getOrDefault(emptyList())
        val text = entries.joinToString("\n") { "[${it.stream}] ${it.text}" }
        val crash = runCatching { rt.lastCrash() }.getOrNull()
        val crashText = crash?.raw?.trim().orEmpty()
        return listOf(text, crashText).filter { it.isNotEmpty() }.joinToString("\n")
    }
}
