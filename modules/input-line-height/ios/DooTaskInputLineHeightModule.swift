import ExpoModulesCore
import ObjectiveC
import UIKit

/**
 * 多行输入框设了行高（如 16 号字 22 行高）时的两处修正。
 *
 * 行高不能去掉：中文回退到苹方、自然行高比 SF 大，不设行高时中文行、英文行、空行高矮不一。
 * 用的是预编译的 React 框架，改不了源码，所以在运行时替换 RCTUITextView 的方法。
 */
public class DooTaskInputLineHeightModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DooTaskInputLineHeight")

    OnCreate {
      CaretHeight.install
      EmptyTyping.install
    }
  }
}

private let textViewClass: AnyClass? = NSClassFromString("RCTUITextView")

/**
 * 光标只跟字一样高。设了行高，UITextView 的光标撑满整行，而输入框不像 Text 那样补基线，
 * 多出的空白都在字上方，光标比字高出一截。把光标缩到字体自身高度，并对准汉字的字面居中。
 */
private enum CaretHeight {
  typealias Original = @convention(c) (UITextView, Selector, UITextPosition) -> CGRect
  typealias Replacement = @convention(block) (UITextView, UITextPosition) -> CGRect

  static let selector = #selector(UITextView.caretRect(for:))

  static let install: Void = {
    guard let textViewClass, let method = class_getInstanceMethod(textViewClass, selector) else { return }
    let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
    let replacement: Replacement = { view, position in
      let rect = original(view, selector, position)
      // 隐藏光标时原实现返回 CGRectZero
      guard rect != .zero, let font = font(at: position, in: view) else { return rect }
      let height = font.lineHeight
      guard rect.height > height else { return rect }
      // 行高多出的空白都在字上方，行底就是字体的下行线
      let baseline = rect.maxY + font.descender
      // 按字体上下行线居中会对准英文字母，汉字字面比它高约半点，看着光标偏下；以汉字字面中心（基线上约 0.42 个字号）为准
      let center = baseline - font.pointSize * 0.42
      return CGRect(x: rect.minX, y: center - height / 2, width: rect.width, height: height)
    }
    method_setImplementation(method, imp_implementationWithBlock(replacement))
  }()

  /** 光标处的字体：取光标前一个字的（继续输入时系统沿用的就是它），在开头或没有文字时取输入属性 */
  static func font(at position: UITextPosition, in view: UITextView) -> UIFont? {
    let text = view.attributedText ?? NSAttributedString()
    if text.length > 0 {
      let offset = view.offset(from: view.beginningOfDocument, to: position)
      let index = min(max(offset - 1, 0), text.length - 1)
      if let font = text.attribute(.font, at: index, effectiveRange: nil) as? UIFont { return font }
    }
    return view.typingAttributes[.font] as? UIFont ?? view.font
  }
}

/**
 * 空输入框打的字也带上行高。RN 只在有文字时把输入属性设成光标旁文字的属性；输入框清空后系统把输入属性重置成不带行高的默认值，
 * 打出的第一个字（含换行）没有行高：第一行高度不对，而且与 JS 回传的内容属性不同，RN 会整段重设文字，光标先滑走再跳回。
 * 输入框为空时，打字（含输入法的拼音）前先把输入属性换回 RN 的默认文字属性。
 */
private enum EmptyTyping {
  typealias InsertText = @convention(c) (UITextView, Selector, NSString) -> Void
  typealias SetMarkedText = @convention(c) (UITextView, Selector, NSString?, NSRange) -> Void

  static let insertText = #selector(UITextView.insertText(_:))
  static let setMarkedText = #selector(UITextView.setMarkedText(_:selectedRange:))

  static let install: Void = {
    guard
      let textViewClass,
      let superclass = class_getSuperclass(textViewClass),
      let insertImp = class_getMethodImplementation(superclass, insertText),
      let markImp = class_getMethodImplementation(superclass, setMarkedText)
    else { return }
    let insert = unsafeBitCast(insertImp, to: InsertText.self)
    let insertBlock: @convention(block) (UITextView, NSString) -> Void = { view, text in
      restoreTypingAttributes(view)
      insert(view, insertText, text)
    }
    // RCTUITextView 没有自己实现这两个方法：新增到它身上并调父类（UITextView）的实现，不影响其他输入框
    class_addMethod(textViewClass, insertText, imp_implementationWithBlock(insertBlock), "v@:@")

    let mark = unsafeBitCast(markImp, to: SetMarkedText.self)
    let markBlock: @convention(block) (UITextView, NSString?, NSRange) -> Void = { view, text, range in
      restoreTypingAttributes(view)
      mark(view, setMarkedText, text, range)
    }
    class_addMethod(textViewClass, setMarkedText, imp_implementationWithBlock(markBlock), "v@:@{_NSRange=QQ}")
  }()

  static func restoreTypingAttributes(_ view: UITextView) {
    guard
      view.attributedText.length == 0,
      let attributes = view.value(forKey: "defaultTextAttributes") as? [NSAttributedString.Key: Any]
    else { return }
    view.typingAttributes = attributes
  }
}
