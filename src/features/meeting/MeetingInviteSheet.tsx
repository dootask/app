import * as Clipboard from 'expo-clipboard';
import { Link } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { t, useTranslations } from '../../ui/i18n';
import { ListRow } from '../../ui/List';
import { SheetAction, SheetCard, SheetMembers, sheetForm } from '../../ui/SheetForm';
import type { Colors } from '../../ui/tokens';
import { INVITE_MAX, useInviteList } from '../dialog/MeetingSheet';
import type { WebUser } from '../dialog/message/types';
import { USER_PICKER_TEXTS, UserPicker } from '../user/UserPicker';
import { userApi } from '../user/api';

const TEXTS = [...USER_PICKER_TEXTS, '邀请加入', '邀请成员', '添加', '发送', '复制链接', '复制成功', '最多邀请(*)人'] as const;

function failed(error: unknown) {
  showToast({ message: error instanceof Error ? error.message : String(error), type: 'error' });
}

/**
 * 会议里的「邀请」：选人发会议邀请（经会议机器人发给对方），或复制会议链接
 */
export function MeetingInviteSheet({ meetingId, colors, onClose }: { meetingId: string; colors: Colors; onClose: () => void }) {
  useTranslations(TEXTS);
  const { invited, setInvited, toggle } = useInviteList([]);
  const [picked, setPicked] = useState<Record<number, WebUser>>({});
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [copying, setCopying] = useState(false);

  const send = (close: () => void) => {
    setSending(true);
    userApi.meetingInvite(meetingId, invited).then((msg) => {
      showToast({ message: msg, type: 'success' });
      close();
    }, (error: unknown) => {
      failed(error);
      setSending(false);
    });
  };

  const copyLink = (close: () => void) => {
    setCopying(true);
    userApi.meetingLink(meetingId)
      .then((link) => Clipboard.setStringAsync(link))
      .then(() => {
        showToast({ message: t('复制成功'), type: 'success' });
        close();
      }, (error: unknown) => {
        failed(error);
        setCopying(false);
      });
  };

  return (
    <BottomSheet
      title={t('邀请加入')}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('发送')} disabled={invited.length === 0} busy={sending} colors={colors} onPress={() => send(close)} />}
      overlay={picking && (
        <UserPicker
          title={t('邀请成员')}
          initial={invited.flatMap((id) => (picked[id] ? [picked[id]] : []))}
          max={INVITE_MAX}
          humans
          colors={colors}
          onConfirm={(list) => {
            setPicked((current) => ({ ...current, ...Object.fromEntries(list.map((user) => [user.userid, user])) }));
            setInvited(list.map((user) => user.userid));
          }}
          onClose={() => setPicking(false)}
        />
      )}
    >
      {({ close }) => (
        <View style={sheetForm.body}>
          <SheetMembers
            label={`${t('邀请成员')} · ${invited.length}`}
            members={invited.map((userid) => picked[userid] ?? { userid })}
            colors={colors}
            onRemove={toggle}
            onAdd={() => setPicking(true)}
          />
          <SheetCard colors={colors}>
            <ListRow icon={Link} label={t('复制链接')} disabled={copying} colors={colors} onPress={() => copyLink(close)} />
          </SheetCard>
        </View>
      )}
    </BottomSheet>
  );
}
