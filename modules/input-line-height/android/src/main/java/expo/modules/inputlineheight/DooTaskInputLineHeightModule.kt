package expo.modules.inputlineheight

import android.graphics.Paint.FontMetricsInt
import android.text.Editable
import android.text.Spanned
import android.text.TextWatcher
import android.text.style.LineHeightSpan
import android.text.style.UpdateLayout
import android.view.View
import com.facebook.react.views.text.TextAttributes
import com.facebook.react.views.textinput.ReactEditText
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.reflect.Field
import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.ceil
import kotlin.math.floor

/**
 * 空输入框打的字也带上行高。
 *
 * RN 把行高做成文字上的 span。输入框清空时 RN 换上一段全新的空文字，span 跟着没了；
 * 打出的第一个字（含换行）先按字体自然行高画出来，等 JS 回传内容带回行高 span，字又往下挪约 1pt，看着一抖。
 * 输入框获得焦点时挂上监听：从空到有字的那次修改里，直接给文字补上行高，第一帧就画在最终位置。
 */
class DooTaskInputLineHeightModule : Module() {
  private val observedRoots = Collections.newSetFromMap(WeakHashMap<View, Boolean>())
  private val watchedInputs = Collections.newSetFromMap(WeakHashMap<ReactEditText, Boolean>())

  override fun definition() = ModuleDefinition {
    Name("DooTaskInputLineHeight")

    OnActivityEntersForeground {
      val root = appContext.currentActivity?.window?.decorView ?: return@OnActivityEntersForeground
      if (!observedRoots.add(root)) return@OnActivityEntersForeground
      root.viewTreeObserver.addOnGlobalFocusChangeListener { _, focused ->
        if (focused is ReactEditText && watchedInputs.add(focused)) focused.addTextChangedListener(EmptyTypingWatcher(focused))
      }
    }
  }
}

/** RN 没有公开输入框的行高，从私有的文字属性里读 */
private val textAttributesField: Field? =
  runCatching { ReactEditText::class.java.getDeclaredField("textAttributes").apply { isAccessible = true } }.getOrNull()

private fun lineHeightOf(input: ReactEditText): Float? =
  (textAttributesField?.get(input) as? TextAttributes)?.effectiveLineHeight?.takeUnless { it.isNaN() }

private class EmptyTypingWatcher(private val input: ReactEditText) : TextWatcher {
  private var wasEmpty = false

  override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
    wasEmpty = s.isEmpty()
  }

  override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) = Unit

  override fun afterTextChanged(s: Editable) {
    if (!wasEmpty || s.isEmpty() || s.getSpans(0, s.length, LineHeightSpan::class.java).isNotEmpty()) return
    val height = lineHeightOf(input) ?: return
    s.setSpan(FixedLineHeightSpan(height), 0, s.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
  }
}

/**
 * 与 RN 的行高 span 算法一致：多出的行距上下各分一半。RN 之后带回自己的行高 span 时，
 * 两者叠加的结果不变（行高已经对上，再算一次分到的行距是 0）。
 * 实现 UpdateLayout：只有这类 span 加到文字上时输入框才立即重新排版，否则要等下次改字才生效。
 */
private class FixedLineHeightSpan(height: Float) : LineHeightSpan, UpdateLayout {
  private val lineHeight = ceil(height.toDouble()).toInt()

  override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, v: Int, fm: FontMetricsInt) {
    val leading = lineHeight - (-fm.ascent + fm.descent)
    fm.ascent -= ceil(leading / 2.0f).toInt()
    fm.descent += floor(leading / 2.0f).toInt()
    if (start == 0) fm.top = fm.ascent
    if (end == text.length) fm.bottom = fm.descent
  }
}
