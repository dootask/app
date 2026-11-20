import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { FilledInput } from '../../ui/FilledInput';
import { t } from '../../ui/i18n';
import { ListRow } from '../../ui/List';
import { SheetAction, SheetCard, sheetForm } from '../../ui/SheetForm';
import { type Colors, radius, spacing, typography } from '../../ui/tokens';
import { shellRequest } from '../shared-webview/shellRpc';
import type { PickGroup } from '../user/pickerApi';
import { PickAvatar, pickKey, pickName, type Picked, type PickedUser } from '../user/pickerParts';
import { UserPicker } from '../user/UserPicker';

export const FORWARD_TEXTS = ['留言', '不显示原发送者信息', 'AI开启新会话', '操作失败'] as const;

/** 服务端一次最多发往的会话数 */
const MAX_TARGETS = 50;

export interface ForwardOptions {
  /** "u:用户id" / "d:会话id" */
  targets: string[];
  showSource: boolean;
  message: string;
  /** 选了 AI 时：是否先给它们开启新会话 */
  aiNew?: boolean;
  aiUserids: number[];
}

interface Pending {
  users: PickedUser[];
  groups: PickGroup[];
  resolve: () => void;
  reject: () => void;
}

/**
 * 选会话发送（转发消息、发送任务、发送文件、分享汇报共用，同网页 Forwarder）：人员选择页选会话（人和群，最多 50），确定后弹确认：
 * 收件人、发送的内容（subject，有时）、「AI开启新会话」（aiOption 且选了 AI 时）、「不显示原发送者信息」（sourceOption 时）、留言
 * 确认弹窗取消回到选择页；发送成功两层一起关，最后调用 onClose
 */
export function ForwardSheet({ title, confirmTitle, action, subject, aiOption = true, sourceOption, colors, onSubmit, onClose }: {
  title: string;
  confirmTitle: string;
  action: string;
  subject?: string;
  aiOption?: boolean;
  sourceOption: boolean;
  colors: Colors;
  onSubmit: (options: ForwardOptions) => Promise<void>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  return (
    <>
      <UserPicker
        title={title}
        initial={[]}
        max={MAX_TARGETS}
        target="dialogs"
        colors={colors}
        onConfirm={(users, groups) => new Promise<void>((resolve, reject) => setPending({ users, groups, resolve, reject }))}
        onClose={onClose}
      />
      {pending && (
        <ForwardConfirm
          title={confirmTitle}
          action={action}
          subject={subject}
          aiOption={aiOption}
          sourceOption={sourceOption}
          users={pending.users}
          groups={pending.groups}
          colors={colors}
          onSubmit={onSubmit}
          onClose={(sent) => {
            setPending(null);
            if (sent) pending.resolve();
            else pending.reject();
          }}
        />
      )}
    </>
  );
}

function ForwardConfirm({ title, action, subject, aiOption, sourceOption, users, groups, colors, onSubmit, onClose }: {
  title: string;
  action: string;
  subject?: string;
  aiOption: boolean;
  sourceOption: boolean;
  users: PickedUser[];
  groups: PickGroup[];
  colors: Colors;
  onSubmit: (options: ForwardOptions) => Promise<void>;
  onClose: (sent: boolean) => void;
}) {
  const [hideSource, setHideSource] = useState(false);
  const [aiNew, setAiNew] = useState(true);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const sent = useRef(false);
  const recipients: Picked[] = [...users, ...groups];
  const aiUserids = aiOption ? users.filter((user) => user.ai).map((user) => user.userid) : [];

  // 两个开关的默认值沿用网页上次的选择
  useEffect(() => {
    shellRequest<{ showSource: boolean; aiNew: boolean }>('forward.options').then((options) => {
      setHideSource(!options.showSource);
      setAiNew(options.aiNew);
    }, () => {});
  }, []);

  const submit = (close: () => void) => {
    setSending(true);
    onSubmit({
      targets: recipients.map(pickKey),
      showSource: !hideSource,
      message: message.trim(),
      aiNew: aiUserids.length > 0 ? aiNew : undefined,
      aiUserids,
    }).then(() => {
      sent.current = true;
      close();
    }, (error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setSending(false);
    });
  };

  return (
    <BottomSheet
      title={title}
      onClose={() => onClose(sent.current)}
      right={({ close }) => <SheetAction label={action} busy={sending} colors={colors} onPress={() => submit(close)} />}
    >
      <View style={sheetForm.body}>
        {recipients.length === 1
          ? (
            <View style={[styles.single, sheetForm.inset]}>
              <PickAvatar item={recipients[0]} size={40} />
              <Text style={[typography.body, styles.singleName, { color: colors.text }]} numberOfLines={1}>{pickName(recipients[0])}</Text>
            </View>
          )
          : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.avatars}>
              {recipients.map((item) => <PickAvatar key={pickKey(item)} item={item} size={40} />)}
            </ScrollView>
          )}
        {!!subject && (
          <View style={[styles.subject, sheetForm.inset, { backgroundColor: colors.fill }]}>
            <Text style={[typography.callout, { color: colors.text }]} numberOfLines={3}>{subject}</Text>
          </View>
        )}
        {(aiUserids.length > 0 || sourceOption) && (
          <SheetCard colors={colors}>
            {aiUserids.length > 0 && <ListRow label={t('AI开启新会话')} switchValue={aiNew} onSwitch={setAiNew} colors={colors} />}
            {sourceOption && <ListRow label={t('不显示原发送者信息')} switchValue={hideSource} onSwitch={setHideSource} colors={colors} />}
          </SheetCard>
        )}
        <FilledInput value={message} onChangeText={setMessage} placeholder={t('留言')} editable={!sending} style={sheetForm.inset} />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  single: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  singleName: { flex: 1 },
  avatars: { gap: spacing.sm, paddingHorizontal: spacing.page },
  subject: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.block },
});
