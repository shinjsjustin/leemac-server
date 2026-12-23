import React, { useState, useEffect, useCallback, useRef } from 'react';
import AdminLayout from '../AdminLayout/AdminLayout';
import {useNavigate} from 'react-router-dom';
import useSavedSearch from '../../hooks/useSavedSearch';
import usePartFeed from '../../hooks/usePartFeed';
import PartCards from './PartCards';
import OverviewRail from '../ClientComponents/OverviewRail';
import { jwtDecode } from 'jwt-decode';
import { listLists, createList, renameList, deleteList, addPartsToList, getSharing, setSharing, removeMember } from '../../api/adminPartListsApi';
import ListSharePanel from './ListSharePanel';
import { hiddenFromNames, canManageSharing } from './partListShare';
import { canWrite } from '../../config/access';
import { useIsPhone } from '../Overview/StageControl';
import './partLists.css';

const isValidList = (list) => typeof list?.name === 'string' && Array.isArray(list.part_ids);

const ListBar = ({ list, onRename, onDelete }) => {
    const [isRenaming, setIsRenaming] = useState(false);
    const [isConfirming, setIsConfirming] = useState(false);
    const [name, setName] = useState(list.name);

    const save = async () => {
        if (await onRename(list.id, name)) setIsRenaming(false);
    };

    return (
        <div className='part-lists-bar'>
            <strong>{list.name}</strong>
            {isRenaming ? (
                <>
                    <input className='search-input' value={name} onChange={(e) => setName(e.target.value)} />
                    <button type='button' className='search-button' onClick={save}>Save</button>
                </>
            ) : (
                <button type='button' className='search-button' onClick={() => setIsRenaming(true)}>Rename</button>
            )}
            {isConfirming ? (
                <button type='button' className='search-button' onClick={() => onDelete(list.id)}>Confirm</button>
            ) : (
                <button type='button' className='search-button' onClick={() => setIsConfirming(true)}>Delete</button>
            )}
        </div>
    );
};

const readAccessLevel = () => {
    try {
        return jwtDecode(localStorage.getItem('token')).access;
    } catch (e) {
        return 0;
    }
};

const SHARING_ERROR = 'Sharing details could not be loaded or changed.';

const SKELETON_COUNT = 6;

const PartList = () =>{
    const [lists, setLists] = useState([]);
    const [selectedListId, setSelectedListId] = useState(null);
    const [listError, setListError] = useState('');
    const [tickedIds, setTickedIds] = useState(() => new Set());
    const [isAdding, setIsAdding] = useState(false);
    const [addError, setAddError] = useState('');
    const [sharing, setSharingState] = useState(null);
    const [sharingError, setSharingError] = useState('');
    const [isPanelOpen, setIsPanelOpen] = useState(false);
    const isPhone = useIsPhone();

    const {
        number, description, searchNum, setSearchNum, searchDesc, setSearchDesc,
        applyNumber, applyDescription, clear,
    } = useSavedSearch('adminPartListSearch');

    const navigate = useNavigate();

    const loadLists = useCallback(async () => {
        const result = await listLists();
        setLists(result.ok && Array.isArray(result.data) ? result.data.filter(isValidList) : []);
    }, []);

    useEffect(() => {
        loadLists();
    }, [loadLists]);

    const handleCreateList = async (name) => {
        const result = await createList(name);
        if (!result.ok) {
            setListError(result.error.message);
            return false;
        }
        setListError('');
        await loadLists();
        return true;
    };

    const handleListChanged = (changed) => {
        setLists((current) => current.map((list) => (list.id === changed.id ? changed : list)));
    };

    const handleRename = async (id, name) => {
        const result = await renameList(id, name);
        if (!result.ok) {
            setListError(result.error.message);
            return false;
        }
        setListError('');
        handleListChanged(result.data);
        return true;
    };

    const handleDelete = async (id) => {
        const result = await deleteList(id);
        if (!result.ok) {
            setListError(result.error.message);
            return;
        }
        setListError('');
        setSelectedListId(null);
        await loadLists();
    };

    useEffect(() => {
        setTickedIds(new Set());
        setAddError('');
    }, [selectedListId]);

    useEffect(() => {
        setSharingState(null);
        setSharingError('');
        if (selectedListId === null) return undefined;
        let isCurrent = true;
        const load = async () => {
            try {
                const result = await getSharing(selectedListId);
                if (!isCurrent) return;
                if (result.ok) setSharingState(result.data);
                else setSharingError(SHARING_ERROR);
            } catch (e) {
                if (isCurrent) setSharingError(SHARING_ERROR);
            }
        };
        load();
        return () => { isCurrent = false; };
    }, [selectedListId]);

    const applySharingChange = async (change) => {
        try {
            const result = await change();
            if (!result.ok) {
                setSharingError(SHARING_ERROR);
                return;
            }
            setSharingError('');
            setSharingState(result.data);
        } catch (e) {
            setSharingError(SHARING_ERROR);
        }
    };

    const handleToggleShare = (enabled) => applySharingChange(() => setSharing(selectedListId, enabled));
    const handleRemoveMember = (companyId) => applySharingChange(() => removeMember(selectedListId, companyId));

    const {
        parts, isLoading, error, isListDone, isDone, loadMore, retry,
    } = usePartFeed({ number, description, listId: selectedListId });
    const sentinelRef = useRef(null);

    // Rebuilt after each load, so a sentinel that is still in view reports again.
    useEffect(() => {
        if (isLoading || error || isDone) return undefined;
        const observer = new window.IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) loadMore();
        });
        observer.observe(sentinelRef.current);
        return () => observer.disconnect();
    }, [parts, isLoading, error, isDone, loadMore]);

    const selectedList = lists.find((list) => list.id === selectedListId);
    const isInList = (part) => selectedList.part_ids.includes(part.id);
    const listParts = selectedList ? parts.filter(isInList) : parts;
    const otherParts = selectedList ? parts.filter((part) => !isInList(part)) : [];
    const skeletonsFor = (isThisSectionLoading) => (isLoading && isThisSectionLoading ? SKELETON_COUNT : 0);

    const handleAddPart = () =>{
        navigate('/add-part');
    }

    const toggleTick = (id) => {
        setTickedIds((current) => {
            const next = new Set(current);
            if (!next.delete(id)) next.add(id);
            return next;
        });
    };

    const handleAddTicked = async () => {
        setIsAdding(true);
        const result = await addPartsToList(selectedList.id, [...tickedIds]);
        setIsAdding(false);
        if (!result.ok) {
            setAddError(result.error.message);
            return;
        }
        handleListChanged(result.data);
        setTickedIds(new Set());
        setAddError('');
    };

    return (
        <AdminLayout current="parts" crumb="Parts">
            <div className='part-lists-layout'>
            {(isPhone || isPanelOpen) && (
                <div className='part-lists-rail'>
                    {!isPhone && (
                        <button type='button' className='search-button part-lists-close' onClick={() => setIsPanelOpen(false)}>Close</button>
                    )}
                    <OverviewRail
                        lists={lists}
                        selectedListId={selectedListId}
                        onSelectList={setSelectedListId}
                        onCreate={handleCreateList}
                    />
                    {listError && <p role='alert' className='part-lists-error'>{listError}</p>}
                </div>
            )}
            {!isPhone && !isPanelOpen && (
                <button type='button' className='search-button part-lists-open' onClick={() => setIsPanelOpen(true)}>Lists</button>
            )}
            <div className='requests'>
                <h2>Parts</h2>
                {!isPhone && !isPanelOpen && listError && <p role='alert' className='part-lists-error'>{listError}</p>}
                {canWrite(readAccessLevel()) && <button onClick={handleAddPart} className='search-button'>Add Part</button>}
                <div className="search-container">
                    <input
                        type="text"
                        placeholder="NUMBER SEARCH"
                        value={searchNum}
                        onChange={(e) => setSearchNum(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && applyNumber()}
                        className="search-input"
                    />
                    <button onClick={applyNumber} className="search-button">
                        Search Number
                    </button>
                    <input
                        type="text"
                        placeholder="DESCRIPTION SEARCH"
                        value={searchDesc}
                        onChange={(e) => setSearchDesc(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && applyDescription()}
                        className="search-input"
                    />
                    <button onClick={applyDescription} className="search-button">
                        Search Desc
                    </button>
                    {(number || description) && (
                        <button onClick={clear} className="search-button">
                            Clear
                        </button>
                    )}
                </div>
                {selectedList && (
                    <ListBar key={selectedList.id} list={selectedList} onRename={handleRename} onDelete={handleDelete} />
                )}
                {selectedList && (
                    <ListSharePanel
                        key={`share-${selectedList.id}`}
                        sharing={sharing}
                        error={sharingError}
                        canManage={canManageSharing(readAccessLevel())}
                        onToggle={handleToggleShare}
                        onRemoveMember={handleRemoveMember}
                    />
                )}
                <PartCards
                    parts={listParts}
                    lists={lists}
                    onListChanged={handleListChanged}
                    hiddenNames={selectedList && ((part) => hiddenFromNames(sharing, part.id))}
                    skeletonCount={skeletonsFor(!selectedList || !isListDone)}
                />
                {selectedList && (
                    <>
                        {isListDone && listParts.length === 0 && (
                            <p className='part-lists-empty'>No parts in this list yet</p>
                        )}
                        <h3 className='part-lists-divider'>Other parts</h3>
                        <PartCards
                            parts={otherParts}
                            lists={lists}
                            onListChanged={handleListChanged}
                            tickedIds={tickedIds}
                            onToggleTick={toggleTick}
                            skeletonCount={skeletonsFor(isListDone)}
                        />
                    </>
                )}
                <div ref={sentinelRef} />
                {isDone && <p className='part-lists-end'>{parts.length > 0 ? 'No more parts' : 'No parts found'}</p>}
                {error && (
                    <div role='alert' className='part-lists-error'>
                        {error.message} <button type='button' className='search-button' onClick={retry}>Retry</button>
                    </div>
                )}
                {selectedList && tickedIds.size > 0 && (
                    <div className='part-lists-confirm'>
                        <button type='button' className='search-button' disabled={isAdding} onClick={handleAddTicked}>
                            {`Add ${tickedIds.size} parts to ${selectedList.name}`}
                        </button>
                        {addError && <p role='alert' className='part-lists-error'>{addError}</p>}
                    </div>
                )}
            </div>
            </div>
        </AdminLayout>
    )
};

export default PartList;