import { AlertTriangle, Eye, RefreshCw } from 'lucide-react';
import '../looks.css';

/**
 * What saving the asset in the editor would do to the shots, said before it
 * is saved.
 *
 * `impact` comes from `assetSaveImpact`: the look's revision either side of
 * the save, which shot-visible fields moved, and the shots whose current
 * takes were made with the look as it was. Nothing is shown for an edit no
 * shot can see. The plain Save button beside this is "keep the takes".
 */
export default function AssetImpactNotice({ impact, tag, lookName, multipleLooks, onSaveAndShow, onSaveAndRegenerate }) {
  if (!impact || impact.fields.length === 0) return null;
  const { shots, revision, fields, alreadyStale = [] } = impact;
  const subject = `<${tag || 'Tag'}>${multipleLooks && lookName ? ` / ${lookName}` : ''}`;
  const moved = `Saving moves ${subject} to revision ${revision.after} (${fields.join(', ')}).`;

  const earlier = alreadyStale.length === 0
    ? ''
    : `${alreadyStale.length === 1
      ? `${alreadyStale[0].shotName || 'One shot'} is`
      : `${alreadyStale.length} shots are`} already stale from an earlier change.`;

  if (shots.length === 0) {
    return (
      <div className="asset-impact quiet">
        <span>
          {moved}{' '}
          {earlier
            ? `${earlier} Nothing else goes stale.`
            : 'No shot has a current take made with it, so nothing goes stale.'}
        </span>
      </div>
    );
  }

  const count = shots.length;
  return (
    <div className="asset-impact">
      <div className="asset-impact-text">
        <AlertTriangle size={14} />
        <span>
          {moved}{' '}
          <strong>{count} shot{count === 1 ? ' has' : 's have'} takes made at revision {revision.before}</strong> and will be marked stale:
        </span>
      </div>
      <ul className="asset-impact-shots">
        {shots.slice(0, 6).map(entry => (
          <li key={entry.shotId} title={entry.reasons.join('\n')}>
            <span className="asset-impact-shot">{entry.shotName || 'Untitled shot'}</span>
            <span className="asset-impact-scene">{entry.sceneName}</span>
            <span className="asset-impact-kinds">{entry.kinds.join(' + ')}</span>
          </li>
        ))}
        {count > 6 && <li className="asset-impact-more">and {count - 6} more</li>}
      </ul>
      {earlier && <span className="asset-impact-more">{earlier}</span>}
      <div className="asset-impact-actions">
        <span>Save keeps the takes as they are. Or:</span>
        <button type="button" className="btn btn-secondary" onClick={onSaveAndShow}>
          <Eye size={13} /> Save and show {count === 1 ? 'it' : 'them'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onSaveAndRegenerate}>
          <RefreshCw size={13} /> Save and regenerate {count}
        </button>
      </div>
    </div>
  );
}
