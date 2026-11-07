import { Square, SquareCheck } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, inputTypography, pressed, radius, spacing, typography } from '../../ui/tokens';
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
 * 选会话发送（转发消息、发送任务共用，同网页 Forwarder）：人员选择页选会话（人和群，最多 50），确定后弹确认：
 * 收件人、「AI开启新会话」（选了 AI 时）、「不显示原发送者信息」（sourceOption 时）、留言
 * 确认弹窗取消回到选择页；发送成功两层一起关，最后调用 onClose
 */
export function ForwardSheet({ title, confirmTitle, action, sourceOption, colors, onSubmit, onClose }: {
  title: string;
  confirmTitle: string;
  action: string;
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
        dialogs
        colors={colors}
        onConfirm={(users, groups) => new Promise<void>((resolve, reject) => setPending({ users, groups, resolve, reject }))}
        onClose={onClose}
      />
      {pending && (
        <ForwardConfirm
          title={confirmTitle}
          action={action}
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

function ForwardConfirm({ title, action, sourceOption, users, groups, colors, onSubmit, onClose }: {
  title: string;
  action: string;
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
  const aiUserids = users.filter((user) => user.ai).map((user) => user.userid);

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
      right={({ close }) => (
        <Pressable hitSlop={8} disabled={sending} onPress={() => submit(close)} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          {sending
            ? <ActivityIndicator color={colors.text3} />
            : <Text style={[typography.body, { color: colors.primaryText }]}>{action}</Text>}
        </Pressable>
      )}
    >
      <View style={styles.body}>
        {recipients.length === 1
          ? (
            <View style={styles.single}>
              <PickAvatar item={recipients[0]} size={40} />
              <Text style={[typography.body, styles.singleName, { color: colors.text }]} numberOfLines={1}>{pickName(recipients[0])}</Text>
            </View>
          )
          : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.avatars}>
              {recipients.map((item) => <PickAvatar key={pickKey(item)} item={item} size={40} />)}
            </ScrollView>
          )}
        {(aiUserids.length > 0 || sourceOption) && (
          <View style={styles.options}>
            {aiUserids.length > 0 && <OptionRow label={t('AI开启新会话')} value={aiNew} onChange={setAiNew} colors={colors} />}
            {sourceOption && <OptionRow label={t('不显示原发送者信息')} value={hideSource} onChange={setHideSource} colors={colors} />}
          </View>
        )}
        <TextInput
          value={message}
          onChangeText={setMessage}
          placeholder={t('留言')}
          placeholderTextColor={colors.text3}
          multiline
          editable={!sending}
          style={[inputTypography.body, styles.message, { backgroundColor: colors.fill, color: colors.text }]}
        />
      </View>
    </BottomSheet>
  );
}

/** 勾选项：方框图标 + 文字，整行可点（两端一致，不用平台 Switch） */
function OptionRow({ label, value, onChange, colors }: { label: string; value: boolean; onChange: (value: boolean) => void; colors: Colors }) {
  return (
    <Pressable onPress={() => onChange(!value)} hitSlop={{ left: 8, right: 8 }} style={({ pressed: down }) => [styles.option, down && { opacity: pressed.iconOpacity }]}>
      <Icon icon={value ? SquareCheck : Square} color={value ? colors.primary : colors.text3} size={22} />
      <Text style={[typography.callout, { color: colors.text2 }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.page, paddingBottom: spacing.md, gap: spacing.md },
  single: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  singleName: { flex: 1 },
  avatars: { gap: spacing.sm },
  options: { alignItems: 'flex-start', gap: spacing.xs },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  message: { minHeight: 40, maxHeight: 120, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.block },
});
