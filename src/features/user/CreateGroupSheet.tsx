import { Camera } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { FilledInput } from '../../ui/FilledInput';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { SheetAction, SheetMembers, sheetForm } from '../../ui/SheetForm';
import { type Colors, pressed, spacing } from '../../ui/tokens';
import type { Candidate } from '../dialog/info/api';
import { AVATAR_TEXTS, chooseAvatar } from '../dialog/info/pickAvatar';
import { userApi } from './api';
import { USER_PICKER_TEXTS, UserPicker } from './UserPicker';

export const CREATE_GROUP_TEXTS = [
  ...USER_PICKER_TEXTS, ...AVATAR_TEXTS, '创建群组', '创建', '群名称（选填）', '群成员', '添加', '操作失败',
] as const;

/** 与网页一致：除自己外最多选 100 人 */
const MAX_MEMBERS = 100;

/**
 * 创建群组：头像、群名称（都可空）与成员（预选对方），创建后打开新群
 * 自己总在群里：排在成员第一位、移不掉，选人时不算在内；新群等弹窗滑出、onClose 之后再打开（使用方在 onClose 里退出页面时，新群开在退出之后）
 */
export function CreateGroupSheet({ initial, colors, onClose }: { initial: Candidate[]; colors: Colors; onClose: () => void }) {
  const [selected, setSelected] = useState<Candidate[]>(initial);
  const [name, setName] = useState('');
  const [image64, setImage64] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [self, setSelf] = useState<Candidate | null>(null);
  const [creating, setCreating] = useState(false);
  // 关闭动画里调用的是点「创建」那一刻的 onClose，新群 ID 用 ref 才读得到
  const created = useRef(0);

  useEffect(() => {
    userApi.self().then(setSelf, () => {});
  }, []);

  const changeAvatar = () => chooseAvatar(setImage64);

  const create = (close: () => void) => {
    setCreating(true);
    userApi.createGroup({ userids: selected.map((user) => user.userid), name: name.trim(), ...(image64 ? { image64 } : {}) }).then(({ dialogId }) => {
      created.current = dialogId;
      close();
    }, (error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setCreating(false);
    });
  };

  return (
    <BottomSheet
      list
      title={t('创建群组')}
      onClose={() => {
        onClose();
        if (created.current > 0) userApi.openDialog(created.current).catch(() => {});
      }}
      right={({ close }) => <SheetAction label={t('创建')} disabled={selected.length === 0} busy={creating} colors={colors} onPress={() => create(close)} />}
      overlay={picking && <UserPicker initial={selected} max={MAX_MEMBERS} colors={colors} onConfirm={setSelected} onClose={() => setPicking(false)} />}
    >
      <SheetScrollView contentContainerStyle={sheetForm.body} keyboardShouldPersistTaps="handled">
        <View style={[styles.head, sheetForm.inset]}>
          <Pressable onPress={changeAvatar} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
            {image64
              ? <Image source={image64} style={styles.avatar} contentFit="cover" />
              : (
                <View style={[styles.avatar, styles.avatarEmpty, { backgroundColor: colors.fill }]}>
                  <Icon icon={Camera} color={colors.text3} size={28} />
                </View>
              )}
          </Pressable>
          <FilledInput value={name} onChangeText={setName} placeholder={t('群名称（选填）')} returnKeyType="done" style={styles.input} />
        </View>
        <SheetMembers
          label={`${t('群成员')} · ${selected.length + 1}`}
          members={self ? [self, ...selected] : selected}
          locked={self?.userid}
          colors={colors}
          onRemove={(userid) => setSelected(selected.filter((item) => item.userid !== userid))}
          onAdd={() => setPicking(true)}
        />
      </SheetScrollView>
    </BottomSheet>
  );
}

const AVATAR_SIZE = 72;

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: { width: AVATAR_SIZE, height: AVATAR_SIZE, borderRadius: AVATAR_SIZE / 2 },
  avatarEmpty: { alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1 },
});
