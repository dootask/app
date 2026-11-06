import { Fragment, useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { t } from '../../ui/i18n';
import { GroupBand } from '../../ui/List';
import { showInputSheet } from '../../ui/InputSheet';
import { spacing, typography, type Colors } from '../../ui/tokens';
import type { WebUser } from '../dialog/message/types';
import { taskApi, type Conflict } from './api';
import { submitTimes, toastFailure } from './confirm';
import { formatRange } from './times';

export const TIMES_CHANGE_TEXTS = [
  '修改任务时间', '清除任务时间', '修改子任务时间', '清除子任务时间', '请输入修改备注', '请输入清除备注', '计划时间冲突提示', '忽略并继续', '未知成员',
] as const;

/** 时间变化不到这么多不算修改（同网页） */
const SAME_THRESHOLD = 60 * 1000;

export interface ConflictPrompt {
  list: Conflict[];
  users: Record<number, WebUser>;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** 取消（备注框、冲突提示）不算失败 */
const cancelled = () => new Error('');

/** 改时间的对象：任务或子任务（时间为毫秒时间戳，0 为未设置） */
export interface TimesTarget {
  id: number;
  startAt: number;
  endAt: number;
  /** 子任务：own 为有自己的截止时间，follow 为跟着主任务（这时改时间不用填备注，同网页） */
  subtask?: 'own' | 'follow';
}

const DESC_TITLES = {
  task: ['修改任务时间', '清除任务时间'],
  subtask: ['修改子任务时间', '清除子任务时间'],
} as const;

/** 填修改 / 清除备注：确定 resolve 备注，取消 reject */
function askDesc(clear: boolean, subtask: boolean): Promise<string> {
  const placeholder = t(clear ? '请输入清除备注' : '请输入修改备注');
  return new Promise((resolve, reject) => {
    showInputSheet({
      title: t(DESC_TITLES[subtask ? 'subtask' : 'task'][clear ? 1 : 0]),
      placeholder,
      okStyle: clear ? 'destructive' : 'default',
      onOk: (value) => {
        if (!value.trim()) return Promise.reject(new Error(placeholder));
        resolve(value.trim());
        return Promise.resolve();
      },
      onCancel: () => reject(cancelled()),
    });
  });
}

/**
 * 改计划时间（同网页 updateData('times')）：原来有时间且没给备注时先填备注（变化不到 1 分钟不改），
 * 负责人在新时段已有任务时列出来让用户决定是否继续，最后提交（要确认的再弹确认框）。
 * change 的 Promise 在取消或失败时 reject（失败已提示）；sheet 由使用方渲染
 */
export function useTimesChange(target: TimesTarget, colors: Colors) {
  const [prompt, setPrompt] = useState<ConflictPrompt | null>(null);
  const { id, startAt, endAt, subtask } = target;

  const checkConflicts = useCallback((start: number, end: number) => {
    if (!(start > 0 && end > 0)) return Promise.resolve();
    return taskApi.conflicts(id, start, end).then(({ list, users }) => {
      if (list.length === 0) return undefined;
      return new Promise<void>((resolve, reject) => {
        setPrompt({ list, users: Object.fromEntries(users.map((user) => [user.userid, user])), resolve, reject });
      });
    });
  }, [id]);

  const change = useCallback(({ start, end }: { start: number; end: number }, desc?: string): Promise<void> => {
    const had = startAt > 0;
    if (had && Math.abs(start - startAt) < SAME_THRESHOLD && Math.abs(end - endAt) < SAME_THRESHOLD) return Promise.resolve();
    const ask = had && !desc && subtask !== 'follow' ? askDesc(!(start > 0 && end > 0), !!subtask) : Promise.resolve(desc);
    return ask
      .then((note) => checkConflicts(start, end).then(() => note))
      .catch((error: unknown) => {
        toastFailure(error);
        throw error;
      })
      .then((note) => submitTimes((confirmed) => taskApi.setTimes(id, { start, end, desc: note, confirmed })));
  }, [id, startAt, endAt, subtask, checkConflicts]);

  const sheet = prompt && (
    <ConflictSheet
      prompt={prompt}
      colors={colors}
      onContinue={() => prompt.resolve()}
      onClose={() => {
        prompt.reject(cancelled());
        setPrompt(null);
      }}
    />
  );

  return { change, sheet };
}

/** 计划时间冲突：列出负责人在这段时间里已有的任务，「忽略并继续」或关闭取消 */
export function ConflictSheet({ prompt, colors, onContinue, onClose }: {
  prompt: ConflictPrompt; colors: Colors; onContinue: () => void; onClose: () => void;
}) {
  return (
    <BottomSheet
      title={t('计划时间冲突提示')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable
          hitSlop={8}
          onPress={() => {
            onContinue();
            close();
          }}
        >
          <Text style={[typography.callout, styles.action, { color: colors.primaryText }]}>{t('忽略并继续')}</Text>
        </Pressable>
      )}
      list
    >
      {({ bottom }) => (
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: spacing.md + bottom }]}>
        {prompt.list.map((item, order) => {
          const user = prompt.users[item.userid];
          const name = user?.nickname || t('未知成员');
          return (
            <Fragment key={item.userid}>
              {order > 0 && <GroupBand colors={colors} />}
              <View style={styles.group}>
                <View style={styles.user}>
                  <UserAvatar userid={item.userid} uri={user?.userimg} name={name} bot={user?.bot} size={24} />
                  <Text style={[typography.subhead, styles.flex, { color: colors.text }]} numberOfLines={1}>{name}</Text>
                </View>
                {item.projects.map((project, index) => (
                  <View key={index} style={styles.project}>
                    <Text style={[typography.caption, { color: colors.text3 }]} numberOfLines={1}>{project.name}</Text>
                    {project.tasks.map((entry) => (
                      <View key={entry.id} style={styles.task}>
                        <Text style={[typography.subhead, styles.flex, { color: colors.text }]} numberOfLines={1}>{entry.name}</Text>
                        {entry.startAt > 0 && entry.endAt > 0 && (
                          <Text style={[typography.caption, { color: colors.text3 }]}>{formatRange(entry.startAt, entry.endAt)}</Text>
                        )}
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </Fragment>
          );
        })}
      </ScrollView>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  action: { fontWeight: '600' },
  body: { paddingBottom: spacing.md },
  group: { paddingHorizontal: spacing.page, paddingVertical: spacing.sm, gap: spacing.sm },
  user: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
  project: { gap: spacing.xs },
  task: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
