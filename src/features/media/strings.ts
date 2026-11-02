export function mediaStrings(language: string) {
  if (/^zh[-_]?(hant|cht|tw|hk)/i.test(language)) {
    return {
      image: '圖片', close: '關閉', failed: '圖片載入失敗', videoFailed: '影片載入失敗', pictureInPicture: '子母畫面', expired: '預覽已失效',
      save: '儲存到相簿', saved: '已儲存到相簿', saveFailed: '儲存失敗', share: '分享', forward: '轉發', scan: '識別圖中二維碼', copied: '已複製', cancel: '取消',
    };
  }
  if (!language || /^zh/i.test(language)) {
    return {
      image: '图片', close: '关闭', failed: '图片加载失败', videoFailed: '视频加载失败', pictureInPicture: '画中画', expired: '预览已失效',
      save: '保存到相册', saved: '已保存到相册', saveFailed: '保存失败', share: '分享', forward: '转发', scan: '识别图中二维码', copied: '已复制', cancel: '取消',
    };
  }
  return {
    image: 'Image', close: 'Close', failed: 'Unable to load image', videoFailed: 'Unable to load video', pictureInPicture: 'Picture in Picture', expired: 'Preview expired',
    save: 'Save to Photos', saved: 'Saved to Photos', saveFailed: 'Save failed', share: 'Share', forward: 'Forward', scan: 'Scan QR code in image', copied: 'Copied', cancel: 'Cancel',
  };
}
