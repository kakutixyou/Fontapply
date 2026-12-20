import React from 'react';

interface Props {
  projectId: number | null;
  character?: string | null;
  isDirty: boolean;
}

export function MojiHandoff({ projectId, character, isDirty }: Props) {
  const base = import.meta.env.VITE_FONT_API_BASE_URL || 'http://127.0.0.1:8000';
  const query = new URLSearchParams({
    project: String(projectId ?? 0),
    mode: 'mix',
    text: character || 'A',
  });
  const url = `${base.replace(/\/$/, '')}/moji/?${query}`;
  const link = { target: '_blank', rel: 'noopener noreferrer', style: { color: '#fff' } };

  return (
    <nav aria-label="Moji Studio" style={{
      padding: '8px 16px', background: '#5034ad', color: '#fff',
      display: 'flex', flexWrap: 'wrap', gap: '16px',
    }}>
      <strong>Moji Studio</strong>
      {isDirty ? (
        <span role="status">編集中の字形を保存すると、混植画面を開けます。</span>
      ) : (
        <>
          <a {...link} href={url}>混植を編集・作品を再開</a>
          <a {...link} href={url + '&outlines=latest'}>最新の字形で開く</a>
          <small>混植をそのまま使う場合は「作品を再開」を選択してください。「最新の字形で開く」は取得した保存字形を優先します。</small>
        </>
      )}
    </nav>
  );
}
