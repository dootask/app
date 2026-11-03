import { router } from 'expo-router';
import { Camera } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { UserAvatar, type AvatarSize } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { ListRow, ListSection } from '../../../ui/List';
import { PageHeader } from '../../../ui/PageHeader';
import { type Colors, inputTypography, pressed, radius, spacing, typography, useColors } from '../../../ui/tokens';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { dialogInfoApi as api, type BotChanges, type BotData } from './api';
import { pickAvatar } from './pickAvatar';

const TEXTS = [
  '修改资料', '保存', '头像', '名称', '消息保留', '[day_unit].天', '默认：90天', 'Webhook事件', '正在修改系统机器人：(*)', '操作失败', '加载失败',
] as const;

/** 名称最长字数、消息保留天数范围（与网页一致） */
const NAME_MAX = 20;
const CLEAR_DAY_MAX = 999;
const AVATAR: AvatarSize = 80;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 修改机器人资料（机器人单聊的会话信息页进入）：头像、名称；我的机器人还可改消息保留天数与 Webhook
 */
export function BotEditScreen({ dialogId }: { dialogId: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [bot, setBot] = useState<BotData | null>(null);
  const [error, setError] = useState(false);
  const [image64, setImage64] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [clearDay, setClearDay] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.bot(dialogId).then((data) => {
      setBot(data);
      setName(data.name);
      setClearDay(data.clearDay ? String(data.clearDay) : '');
      setWebhookUrl(data.webhookUrl);
      setEvents(data.webhookEvents);
    }).catch(() => setError(true));
  }, [dialogId]);

  if (!bot) {
    return (
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        <PageHeader title={t('修改资料')} colors={colors} onBack={() => router.back()} />
        {error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }

  const changes: BotChanges = {};
  if (image64) changes.image64 = image64;
  if (name.trim() !== bot.name) changes.name = name.trim();
  if (bot.own) {
    const day = Math.min(CLEAR_DAY_MAX, Math.max(1, parseInt(clearDay, 10) || 0));
    if (clearDay && day !== bot.clearDay) changes.clearDay = day;
    if (webhookUrl.trim() !== bot.webhookUrl) changes.webhookUrl = webhookUrl.trim();
    if (events.length !== bot.webhookEvents.length || events.some((item) => !bot.webhookEvents.includes(item))) changes.webhookEvents = events;
  }
  const canSave = !saving && !!name.trim() && Object.keys(changes).length > 0;

  const save = () => {
    setSaving(true);
    api.saveBot(dialogId, changes).then(({ msg }) => {
      if (msg) showToast({ message: msg, type: 'success' });
      router.back();
    }).catch((reason: unknown) => {
      failed(reason);
      setSaving(false);
    });
  };
  const toggleEvent = (value: string, on: boolean) => {
    setEvents((prev) => (on ? [...prev, value] : prev.filter((item) => item !== value)));
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader
        title={t('修改资料')}
        colors={colors}
        onBack={() => router.back()}
        right={(
          <Pressable hitSlop={8} disabled={!canSave} onPress={save} style={styles.headerAction}>
            {saving
              ? <ActivityIndicator color={colors.text3} />
              : <Text style={[typography.body, { color: canSave ? colors.primaryText : colors.text4 }]}>{t('保存')}</Text>}
          </Pressable>
        )}
      />
      <KeyboardAwareScrollView
        bottomOffset={spacing.xl}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xxl }]}
      >
        {!!bot.systemName && (
          <Text style={[typography.footnote, styles.warning, { color: colors.danger, backgroundColor: colors.surface }]}>
            {t('正在修改系统机器人：(*)', bot.systemName)}
          </Text>
        )}

        <Pressable
          onPress={() => pickAvatar().then((picked) => picked && setImage64(picked)).catch(failed)}
          accessibilityLabel={t('头像')}
          style={({ pressed: down }) => [styles.avatar, down && { opacity: pressed.iconOpacity }]}
        >
          <UserAvatar userid={bot.userid} uri={image64 ?? bot.avatar} name={name || bot.name} bot size={AVATAR} />
          <View style={[styles.camera, { backgroundColor: colors.surface, borderColor: colors.bg }]}>
            <Icon icon={Camera} color={colors.text2} size={16} />
          </View>
        </Pressable>

        <ListSection colors={colors}>
          <Field label={t('名称')} colors={colors}>
            <TextInput
              value={name}
              onChangeText={setName}
              maxLength={NAME_MAX}
              placeholderTextColor={colors.text3}
              style={[inputTypography.body, styles.fieldInput, { color: colors.text }]}
            />
          </Field>
          {bot.own && (
            <Field label={t('消息保留')} colors={colors}>
              <TextInput
                value={clearDay}
                onChangeText={(text) => setClearDay(text.replace(/\D/g, ''))}
                keyboardType="number-pad"
                maxLength={3}
                placeholder={t('默认：90天')}
                placeholderTextColor={colors.text3}
                style={[inputTypography.body, styles.fieldInput, { color: colors.text }]}
              />
              <Text style={[typography.body, { color: colors.text3 }]}>{t('[day_unit].天')}</Text>
            </Field>
          )}
          {bot.own && (
            <Field label="Webhook" colors={colors}>
              <TextInput
                value={webhookUrl}
                onChangeText={setWebhookUrl}
                maxLength={255}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="https://"
                placeholderTextColor={colors.text3}
                style={[inputTypography.body, styles.fieldInput, { color: colors.text }]}
              />
            </Field>
          )}
        </ListSection>

        {bot.own && (
          <ListSection title={t('Webhook事件')} colors={colors}>
            {bot.events.map((item) => (
              <ListRow
                key={item.value}
                label={item.label}
                switchValue={events.includes(item.value)}
                onSwitch={(on) => toggleEvent(item.value, on)}
                colors={colors}
              />
            ))}
          </ListSection>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

/** 表单行：左侧字段名，右侧输入 */
function Field({ label, colors, children }: { label: string; colors: Colors; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={[typography.body, styles.fieldLabel, { color: colors.text }]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  headerAction: { paddingHorizontal: spacing.md },
  body: { paddingTop: spacing.xl, gap: spacing.xl },
  warning: { marginHorizontal: spacing.page, padding: spacing.md, borderRadius: radius.card, overflow: 'hidden' },
  avatar: { alignSelf: 'center' },
  camera: { position: 'absolute', right: -2, bottom: -2, width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  field: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg },
  fieldLabel: { minWidth: 72 },
  fieldInput: { flex: 1, minHeight: 38, paddingVertical: spacing.sm, textAlign: 'right' },
});
