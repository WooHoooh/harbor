package com.harbor.app

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.fellow99.nodebridge.NodeState
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var overlay: LinearLayout
    private lateinit var statusText: TextView
    private lateinit var detailText: TextView
    private lateinit var detailScroll: ScrollView
    private lateinit var retryButton: Button

    private val ui = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var loaded = false
    private var startedAt = 0L

    private val timeoutMs = 60_000L

    private val pollTask: Runnable = object : Runnable {
        override fun run() {
            if (loaded) return
            io.execute {
                val ready = serverAnswers()
                ui.post {
                    if (loaded) return@post
                    if (ready) {
                        loaded = true
                        overlay.visibility = View.GONE
                        webView.loadUrl(HarborFiles.SERVER_URL)
                        return@post
                    }
                    val state = HarborRuntime.runtime(applicationContext).state.value
                    val failed = state is NodeState.Failed || state is NodeState.Exited
                    if (failed || System.currentTimeMillis() - startedAt > timeoutMs) {
                        showFailure(state)
                    } else {
                        ui.postDelayed(pollTask, 500)
                    }
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildContent())
        configureWebView()
        HarborService.start(this)
        requestNotificationPermission()
        restartPolling()
    }

    /** Android 13+ hides the server notification until the user allows notifications. */
    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_NOTIFICATIONS && grantResults.any { it == PackageManager.PERMISSION_GRANTED }) {
            // Post the foreground notification again so it shows now that permission is granted.
            HarborService.start(this)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        webView.loadUrl(HarborFiles.SERVER_URL)
    }

    override fun onDestroy() {
        ui.removeCallbacksAndMessages(null)
        io.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    private fun buildContent(): View {
        val root = FrameLayout(this)
        root.setBackgroundColor(getColor(R.color.bg))

        webView = WebView(this)
        webView.setBackgroundColor(getColor(R.color.bg))
        root.addView(
            webView,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )

        overlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(28), dp(32), dp(28), dp(32))
            setBackgroundColor(getColor(R.color.bg))
            visibility = View.VISIBLE
        }

        overlay.addView(TextView(this).apply {
            text = getString(R.string.app_name)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 34f)
            setTextColor(getColor(R.color.fg))
            gravity = Gravity.CENTER
        })

        statusText = TextView(this).apply {
            text = getString(R.string.status_starting)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setTextColor(getColor(R.color.muted))
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, dp(14))
        }
        overlay.addView(statusText)

        detailText = TextView(this).apply {
            text = getString(R.string.status_note)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(getColor(R.color.muted))
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
        }
        detailScroll = ScrollView(this).apply {
            addView(detailText)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(180))
            visibility = View.VISIBLE
        }
        overlay.addView(detailScroll)

        retryButton = Button(this).apply {
            text = getString(R.string.action_restart)
            visibility = View.GONE
            setOnClickListener { restartApp() }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(18) }
        }
        overlay.addView(retryButton)

        root.addView(
            overlay,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        return root
    }

    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri: Uri = request.url
                val host = uri.host.orEmpty()
                if (uri.scheme == "http" && (host == "127.0.0.1" || host == "localhost") && uri.port == HarborFiles.PORT) return false
                if (uri.scheme == "http" || uri.scheme == "https") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                }
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                loaded = false
                statusText.text = getString(R.string.status_connection_lost, error.description?.toString().orEmpty())
                detailText.text = getString(R.string.status_connection_note)
                retryButton.visibility = View.GONE
                overlay.visibility = View.VISIBLE
                restartPolling()
            }
        }
    }

    private fun restartPolling() {
        ui.removeCallbacks(pollTask)
        startedAt = System.currentTimeMillis()
        ui.post(pollTask)
    }

    private fun showFailure(state: NodeState?) {
        overlay.visibility = View.VISIBLE
        statusText.text = getString(R.string.status_failed)
        retryButton.visibility = View.VISIBLE
        io.execute {
            val lines = mutableListOf<String>()
            val failure = HarborRuntime.failureText(state)
            if (failure.isNotBlank()) lines.add(failure)
            val logs = HarborRuntime.logsText(applicationContext, 80)
            if (logs.isNotBlank()) lines.add(logs)
            val text = if (lines.isEmpty()) getString(R.string.status_failed_note) else lines.joinToString("\n\n")
            ui.post {
                detailText.text = text
                detailScroll.post { detailScroll.fullScroll(View.FOCUS_DOWN) }
            }
        }
    }

    private fun restartApp() {
        retryButton.isEnabled = false
        statusText.text = getString(R.string.status_restarting)
        val intent = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        val pending = PendingIntent.getActivity(
            this,
            1,
            intent,
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
        )
        val alarms = getSystemService(ALARM_SERVICE) as AlarmManager
        alarms.set(AlarmManager.RTC, System.currentTimeMillis() + 800, pending)
        android.os.Process.killProcess(android.os.Process.myPid())
    }

    private fun serverAnswers(): Boolean {
        return try {
            val conn = (URL("${HarborFiles.SERVER_URL}api/version").openConnection() as HttpURLConnection).apply {
                connectTimeout = 800
                readTimeout = 800
                requestMethod = "GET"
            }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..499
        } catch (_: Throwable) {
            false
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val REQUEST_NOTIFICATIONS = 41
    }
}
