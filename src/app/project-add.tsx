import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { projectAddApi, type ColumnTemplate } from '../features/project/api';
import { PROJECT_ADD_TEXTS, ProjectAddSheet } from '../features/project/ProjectAddSheet';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/**
 * 网页的「新建项目」（应用页、项目列表等，命令 project.add）：透明页上只有新建项目弹窗，下面仍是网页
 * 模板取到后再弹出，取不到直接退回
 */
export default function ProjectAddPage() {
  const colors = useColors();
  useTranslations(PROJECT_ADD_TEXTS);
  const [init, setInit] = useState<{ templates: ColumnTemplate[]; ai: boolean } | null>(null);

  useEffect(() => {
    let stale = false;
    projectAddApi.init().then((res) => !stale && setInit(res), () => !stale && router.back());
    return () => {
      stale = true;
    };
  }, []);

  return init && <ProjectAddSheet templates={init.templates} ai={init.ai} colors={colors} onClose={() => router.back()} />;
}
