import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../api/apiFetch';
import { canWrite } from '../../config/access';
import { NOTE_TABS, SHARED_LABEL, visibilityLabel } from '../noteLabels';
import { uploadFiles } from '../AdminComponents/uploadFiles';
import './jobSide.css';

export default function JobNotes({ jobId, userId, accessLevel }) {
  const [notes, setNotes] = useState([]);
  const [tab, setTab] = useState('all');
  const [draft, setDraft] = useState('');
  const [shared, setShared] = useState(false);
  const [attached, setAttached] = useState([]);
  const inputRef = useRef(null);
  // A note whose files were refused, so pressing Add note again does not save it twice.
  const savedRef = useRef(null);

  const fetchNotes = useCallback(async () => {
    try {
      const res = await apiFetch(`/internal/notes/getnote?jobid=${jobId}`);
      const data = await res.json();
      if (res.status !== 200) return console.error(data);
      setNotes(await Promise.all(data.map(async (note) => {
        const fileRes = await apiFetch(`/internal/notes/getblob?noteID=${note.id}`);
        const files = fileRes.ok ? await fileRes.json() : [];
        return { ...note, files: files.map((f) => ({ ...f, fileID: f.id })) };
      })));
    } catch (e) {
      console.error(e);
    }
  }, [jobId]);

  useEffect(() => { fetchNotes(); }, [fetchNotes]);

  const addNote = async () => {
    if (!draft.trim()) return alert('Note content cannot be empty.');
    try {
      const saved = savedRef.current;
      let noteId = saved?.jobId === jobId && saved.content === draft && saved.shared === shared ? saved.id : null;
      if (noteId === null) {
        const res = await apiFetch('/internal/notes/newnote', {
          method: 'POST',
          body: { content: draft, userid: userId, jobid: jobId, shared },
        });
        const data = await res.json();
        if (res.status !== 201) {
          console.error(data);
          return alert('Failed to add note.');
        }
        noteId = data.id;
      }
      if (attached.length > 0) {
        const { ok, message } = await uploadFiles(`/internal/notes/uploadblob?id=${noteId}`, attached);
        if (!ok) {
          savedRef.current = { id: noteId, jobId, content: draft, shared };
          fetchNotes();
          return alert(`The note was saved, but its files were not: ${message}`);
        }
      }
      savedRef.current = null;
      setDraft('');
      setAttached([]);
      fetchNotes();
    } catch (e) {
      console.error(e);
      alert('Error occurred while adding note.');
    }
  };

  const toggleShare = async (note) => {
    try {
      const res = await apiFetch('/internal/notes/share', { method: 'PUT', body: { id: note.id, shared: !note.shared } });
      if (res.status !== 200) {
        console.error(await res.json());
        return alert('Failed to update note sharing.');
      }
      fetchNotes();
    } catch (e) {
      console.error(e);
      alert('Error occurred while updating note sharing.');
    }
  };

  const deleteNote = async (id) => {
    try {
      const res = await apiFetch('/internal/notes/delete', { method: 'DELETE', body: { id } });
      if (res.status !== 200) {
        console.error(await res.json());
        return alert('Failed to delete note.');
      }
      if (savedRef.current?.id === id) savedRef.current = null;
      fetchNotes();
    } catch (e) {
      console.error(e);
      alert('Error occurred while deleting note.');
    }
  };

  const downloadFile = async (file) => {
    try {
      const res = await apiFetch(`/internal/part/blob/download?fileID=${file.fileID}`);
      if (!res.ok) throw new Error('Failed to download file');
      const url = window.URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = file.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Error downloading file:', e);
      alert('Failed to download file. Please try again.');
    }
  };

  const drop = (e) => {
    e.preventDefault();
    setAttached((prev) => [...prev, ...e.dataTransfer.files]);
  };

  const visible = notes.filter(NOTE_TABS.find((t) => t.key === tab).filter);

  return (
    <section className="js-card">
      <header className="js-head">
        <h3>Notes</h3>
        <div className="js-tabs">
          {NOTE_TABS.map(({ key, label, filter }) => (
            <button type="button" key={key} className={key === tab ? 'on' : ''} onClick={() => setTab(key)}>
              {`${label} ${notes.filter(filter).length}`}
            </button>
          ))}
        </div>
      </header>
      <div className="jn-list">
        {visible.map((note) => (
          <div className="jn-note" key={note.id}>
            <span className={`jn-vis ${note.shared ? 'shared' : 'priv'}`}>{visibilityLabel(note)}</span>
            <span>{note.part_number && <b className="jn-part">{note.part_number} </b>}{note.content}</span>
            <small>{note.author}{note.is_client ? ' (client)' : ''} · {new Date(note.created_at).toLocaleString()}</small>
            <div className="jn-actions">
              {!note.is_client && (
                <button type="button" className="jn-toggle" onClick={() => toggleShare(note)}>{note.shared ? 'Unshare' : 'Share'}</button>
              )}
              {canWrite(accessLevel) && (
                <button type="button" className="danger" onClick={() => deleteNote(note.id)}>Delete</button>
              )}
            </div>
            {note.files.map((file) => (
              <button type="button" key={file.id} className="jn-file" onClick={() => downloadFile(file)}>{file.filename}</button>
            ))}
          </div>
        ))}
      </div>
      <div className="jn-compose" onDrop={drop} onDragOver={(e) => e.preventDefault()}>
        <textarea placeholder="Add a note" value={draft} onChange={(e) => setDraft(e.target.value)} />
        {attached.length > 0 && (
          <ul className="jn-attached">
            {attached.map((file, i) => (
              <li key={`${file.name}-${i}`}>{file.name}
                <button type="button" onClick={() => setAttached((prev) => prev.filter((_, j) => j !== i))}>x</button>
              </li>
            ))}
          </ul>
        )}
        <div className="jn-row">
          <label><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> {SHARED_LABEL}</label>
          {canWrite(accessLevel) && (
            <>
              <button type="button" onClick={() => inputRef.current.click()}>Attach</button>
              <input ref={inputRef} type="file" multiple hidden onChange={(e) => setAttached((prev) => [...prev, ...e.target.files])} />
            </>
          )}
          <button type="button" className="primary" onClick={addNote}>Add note</button>
        </div>
      </div>
    </section>
  );
}
