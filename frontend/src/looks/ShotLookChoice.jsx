import { Layers } from 'lucide-react';
import '../looks.css';

/**
 * Which look of each tagged asset this shot uses.
 *
 * Shown in the Generate dialog only for assets that have more than one look.
 * The choice belongs to the shot, not to this one generation: it changes what
 * the asset's tag expands to and which of its images are sent, for every
 * generation of the shot from now on, and the takes made with the other look
 * are marked stale.
 *
 * `entries` is `[{ asset, boundLookId }]` with the document's own asset
 * records; `boundLookId` is null when the shot takes the asset's default.
 */
export default function ShotLookChoice({ entries, onChange }) {
  if (!entries || entries.length === 0) return null;
  return (
    <div className="shot-look-choice">
      <span className="shot-look-choice-label" title="Each asset can have several looks. This shot uses the one chosen here.">
        <Layers size={13} /> Look in this shot
      </span>
      {entries.map(({ asset, boundLookId }) => {
        const defaultLook = asset.looks.find(look => look.id === asset.defaultLookId) || asset.looks[0];
        return (
          <label key={asset.id} className="shot-look-choice-item">
            <span>&lt;{asset.tag}&gt;</span>
            <select
              className="input-field"
              value={boundLookId || ''}
              onChange={(e) => onChange(asset.id, e.target.value || null)}
              aria-label={`Look of ${asset.name || asset.tag} in this shot`}
            >
              <option value="">{defaultLook?.name || 'Default'} (default)</option>
              {asset.looks.filter(look => look.id !== asset.defaultLookId).map(look => (
                <option key={look.id} value={look.id}>{look.name}</option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
