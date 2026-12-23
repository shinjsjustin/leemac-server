import { useCallback, useEffect, useRef, useState } from 'react';
import { listParts } from '../api/adminPartsApi';

const PAGE_SIZE = 40;

const mergeParts = (parts, page) => {
    const byId = new Map([...parts, ...page].map((part) => [part.id, part]));
    return [...byId.values()].sort((a, b) => b.id - a.id);
};

const startState = (listId) => ({
    parts: [], isLoading: true, error: null, isListDone: !listId, isDone: false,
});

// Admin parts, newest first, 40 at a time. With a list, its parts load to the end before the others.
const usePartFeed = ({ number, description, listId }) => {
    const [feed, setFeed] = useState(() => startState(listId));
    const requestRef = useRef(0);
    // Where the next page comes from; a ref so that two calls in one tick send one request.
    const positionRef = useRef({ stages: [], stage: 0 });

    const loadPage = useCallback(async () => {
        const position = positionRef.current;
        const request = ++requestRef.current;
        position.isBusy = true;
        position.hasFailed = false;
        setFeed((current) => ({ ...current, isLoading: true, error: null }));

        const result = await listParts({ ...position.stages[position.stage], beforeId: position.cursor, limit: PAGE_SIZE });
        if (request !== requestRef.current) return;
        position.isBusy = false;
        if (!result.ok) {
            position.hasFailed = true;
            setFeed((current) => ({ ...current, isLoading: false, error: result.error }));
            return;
        }

        const { parts, pagination } = result.data;
        const isStageOver = !pagination.hasMore;
        if (isStageOver) position.stage += 1;
        position.cursor = isStageOver ? undefined : parts[parts.length - 1].id;
        const isDone = position.stage === position.stages.length;
        setFeed((current) => ({
            ...current,
            parts: mergeParts(current.parts, parts),
            isLoading: false,
            isListDone: position.stages.length === 1 || position.stage > 0,
            isDone,
        }));
        if (isStageOver && !isDone) loadPage();
    }, []);

    useEffect(() => {
        const search = { number, description };
        const stages = listId
            ? [{ ...search, inList: listId }, { ...search, notInList: listId }]
            : [search];
        positionRef.current = { stages, stage: 0 };
        setFeed(startState(listId));
        loadPage();
        return () => { requestRef.current += 1; };
    }, [number, description, listId, loadPage]);

    const loadMore = useCallback(() => {
        const { isBusy, hasFailed, stage, stages } = positionRef.current;
        if (!isBusy && !hasFailed && stage < stages.length) loadPage();
    }, [loadPage]);

    const retry = useCallback(() => {
        if (positionRef.current.hasFailed) loadPage();
    }, [loadPage]);

    return { ...feed, loadMore, retry };
};

export default usePartFeed;
