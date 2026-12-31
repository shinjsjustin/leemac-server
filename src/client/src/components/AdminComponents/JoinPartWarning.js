import React from 'react';
import { JOIN, NEW_NUMBER } from './joinChoices';

const JoinPartWarning = ({ companies, choice, onUseNewNumber, onJoin }) => (
    <div className="review-warning join-warning">
        <span>
            This part number belongs to {companies.join(' and ')}. If you join it, both clients can see its drawings.
        </span>
        <button type="button" aria-pressed={choice === NEW_NUMBER} onClick={onUseNewNumber}>Use a new number</button>
        <button type="button" aria-pressed={choice === JOIN} onClick={onJoin}>Join anyway</button>
    </div>
);

export default JoinPartWarning;
