import React from 'react';
import { Link } from 'react-router-dom';
import DrawingTile from '../ClientComponents/DrawingTile';
import { createDrawingQueue } from '../ClientComponents/drawingQueue';
import { fetchAdminDrawingUrl } from '../../api/adminDrawing';
import PartListsMenu from './PartListsMenu';
import './partLists.css';

const TILE_WIDTH_PX = 300;
const TILE_ASPECT = 1.4;

const enqueuePartDrawing = createDrawingQueue({ fetchUrl: fetchAdminDrawingUrl }).enqueue;

function Card({ part, lists, onListChanged, tickedIds, onToggleTick, hiddenNames }) {
    const names = hiddenNames ? hiddenNames(part) : [];
    return (
        <div className='part-card'>
            <DrawingTile file={part.latest_drawing} width={TILE_WIDTH_PX} aspect={TILE_ASPECT} enqueue={enqueuePartDrawing} isStatic />
            <div className='part-card-number'>
                <Link
                    className='part-card-link'
                    to={`/part/${part.id}`}
                    title={[part.number, part.description].filter(Boolean).join(' ')}
                >
                    {part.number}
                </Link>
            </div>
            <p className='part-card-desc'>{part.description}</p>
            {hiddenNames && (
                <div className='part-card-hidden'>{names.length > 0 && `Hidden from ${names.join(', ')}`}</div>
            )}
            {/* Follows the link in the DOM and is positioned, so it sits above the link's overlay. */}
            {onToggleTick && (
                <input
                    type='checkbox'
                    className='part-card-tick'
                    aria-label={`Add ${part.number}`}
                    checked={tickedIds.has(part.id)}
                    onChange={() => onToggleTick(part.id)}
                />
            )}
            <PartListsMenu partId={part.id} lists={lists} onListChanged={onListChanged} />
        </div>
    );
}

function SkeletonCard({ hasHiddenLine }) {
    return (
        <div className='part-card part-card--skeleton' aria-hidden='true'>
            <div className='portal-tile portal-tile--skeleton' style={{ aspectRatio: String(TILE_ASPECT) }} />
            <div className='part-card-number' />
            <p className='part-card-desc' />
            {hasHiddenLine && <div className='part-card-hidden' />}
            <div className='part-card-button-space' />
        </div>
    );
}

export default function PartCards({ parts, lists, onListChanged, tickedIds, onToggleTick, hiddenNames, skeletonCount = 0 }) {
    return (
        <div className='part-cards'>
            {parts.map((part) => (
                <Card
                    key={part.id}
                    part={part}
                    lists={lists}
                    onListChanged={onListChanged}
                    tickedIds={tickedIds}
                    onToggleTick={onToggleTick}
                    hiddenNames={hiddenNames}
                />
            ))}
            {Array.from({ length: skeletonCount }, (_, index) => (
                <SkeletonCard key={`skeleton-${index}`} hasHiddenLine={Boolean(hiddenNames)} />
            ))}
        </div>
    );
}
