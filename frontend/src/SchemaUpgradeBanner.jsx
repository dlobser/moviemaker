// The bar for a project file that is still in the older format.
//
// Opening one converts it in memory and writes nothing. The file is only
// rewritten once the person agrees, because the conversion cannot be read by
// an older build, and an older build that opened a converted file would save
// over it. So this bar says what will happen and waits; until then nothing is
// saved, which is why, like the autosave guard, it cannot be dismissed.
//
// After the conversion it turns into a quiet note that says where the old
// file went and what the migration could not know, shown once.

import React, { useState } from 'react';
import { Archive, Check, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import './saveGuard.css';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What the migration did and what it marked as unknown, as short lines (SCHEMA_V2.md §5.4). */
export function summariseMigration(report) {
  if (!report) return [];
  const lines = [];
  const merged = report.media.merged.length;
  lines.push(`${plural(report.media.created, 'file')} recorded once each`
    + (merged ? `, ${plural(merged, 'path')} that were spelled more than one way merged` : '')
    + (report.media.external.count ? `, ${report.media.external.count} of them links rather than files` : '') + '.');
  const purposes = report.takes.byPurpose;
  lines.push(`${plural(report.takes.created, 'take')}: ${purposes['shot-image']} image, ${purposes['shot-video']} video, ${purposes.lipsync} lip-sync`
    + (report.takes.importedForSelections.count ? `, and ${report.takes.importedForSelections.count} made for shots showing a file they did not generate` : '') + '.');
  if (report.groups.emptyDropped.count) {
    lines.push(`${plural(report.groups.emptyDropped.count, 'prompt group')} with no results dropped.`);
  }
  const scopes = report.bindings.byScope;
  lines.push(`${plural(report.bindings.created, 'reference assignment')}: ${scopes.project} on the project, ${scopes.scene} on scenes, ${scopes.shot} on shots, ${scopes['asset-look']} on assets`
    + (report.bindings.danglingSkipped.count ? `; ${report.bindings.danglingSkipped.count} that pointed at nothing skipped` : '') + '.');
  if (report.media.unknownOrigin.count) {
    lines.push(`${plural(report.media.unknownOrigin.count, 'file')} whose history the old format did not record are marked unknown.`);
  }
  if (report.takes.inputsIncomplete.count) {
    lines.push(`${plural(report.takes.inputsIncomplete.count, 'take')} may have been sent inputs the old format did not record, and say so.`);
  }
  const confidence = report.takes.byConfidence;
  if (confidence['group-latest'] || confidence.none) {
    lines.push(`Asset state at generation time is exact for ${plural(confidence.exact, 'take')}, approximate for ${confidence['group-latest']}, and unknown for ${confidence.none}.`);
  }
  lines.push('Request ids, seeds and costs were never stored by the old format and read as unknown. Each shot’s selection history starts now.');
  if (report.ids.remapped.length) {
    lines.push(`${plural(report.ids.remapped.length, 'duplicate id')} renamed.`);
  }
  if (report.problems.length) {
    lines.push(`${plural(report.problems.length, 'consistency problem')} found after converting. See the browser console and the saved report.`);
  }
  return lines;
}

export default function SchemaUpgradeBanner({ upgrade, onAccept, onDismiss, busy = false }) {
  const [open, setOpen] = useState(false);
  if (!upgrade) return null;
  const lines = summariseMigration(upgrade.report);

  const details = (
    <>
      <button className="save-guard-link" onClick={() => setOpen(value => !value)}>
        {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />} What the conversion does
      </button>
      {open && (
        <ul className="save-guard-list">
          {lines.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
      )}
    </>
  );

  if (!upgrade.written) {
    // Agreed to, or not worth asking about: the next save converts the file.
    if (upgrade.accepted) return null;
    return (
      <div className="save-guard-banner upgrade" role="alert">
        <Archive size={18} className="save-guard-icon" />
        <div className="save-guard-text">
          <strong>This project was saved by an older version of MovieMaker</strong>
          <span>
            It is open and converted in memory, and nothing has been written. Saving rewrites the project
            file in the new format, which older builds cannot open. A copy of the file as it is now is kept
            in checkpoints/auto-backups first. Until you convert it, changes made here are not saved.
          </span>
          {details}
        </div>
        <div className="save-guard-actions">
          <button className="save-guard-btn" onClick={onAccept} disabled={busy}>
            <Check size={13} /> Convert and save
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="save-guard-banner note" role="status">
      <Info size={18} className="save-guard-icon" />
      <div className="save-guard-text">
        <strong>Project converted to the new format</strong>
        <span>
          {upgrade.backup
            ? `The file as it was is kept at ${upgrade.backup}. `
            : 'A copy of the file as it was is kept with the project’s backups. '}
          Older builds of MovieMaker cannot open this project any more; that copy is the way back.
        </span>
        {details}
      </div>
      <div className="save-guard-actions">
        <button className="save-guard-btn" onClick={onDismiss}>
          <X size={13} /> Dismiss
        </button>
      </div>
    </div>
  );
}
