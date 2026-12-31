import { act } from 'react';
import { render } from '../../testUtils/render';
import EditJobModal from './EditJobModal';
import { apiFetch } from '../../api/apiFetch';

jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));
jest.mock('../../api/jobDocumentsApi', () => ({}));
jest.mock('../../api/printApi', () => ({ printFile: jest.fn(), downloadFile: jest.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const respond = (status, body) => ({ status, json: async () => body });

async function submit(updateResponse) {
  apiFetch.mockImplementation(async (path) =>
    path.includes('getcompanies') ? respond(200, []) : updateResponse);
  const onEdited = jest.fn();
  let view;
  await act(async () => {
    view = render(<EditJobModal job={{}} jobId={7} accessLevel={3} onClose={jest.fn()} onEdited={onEdited} />);
  });
  await act(async () => {
    view.container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  return { onEdited };
}

beforeEach(() => {
  jest.clearAllMocks();
  window.alert = jest.fn();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

test('alerts the server error text when the update fails', async () => {
  const { onEdited } = await submit(respond(409, { error: 'Invoice number INV-5 is already used' }));
  expect(window.alert).toHaveBeenCalledWith('Invoice number INV-5 is already used');
  expect(onEdited).not.toHaveBeenCalled();
});

test.each([
  ['missing', {}],
  ['empty', { error: '' }],
  ['not a string', { error: { code: 1 } }],
])('alerts the old message when the error is %s', async (_name, body) => {
  await submit(respond(500, body));
  expect(window.alert).toHaveBeenCalledWith('Failed to update job details.');
});

test('alerts success and calls onEdited on 200', async () => {
  const { onEdited } = await submit(respond(200, {}));
  expect(window.alert).toHaveBeenCalledWith('Job details updated successfully!');
  expect(onEdited).toHaveBeenCalledTimes(1);
});

// Late evening local time, so the UTC text differs from what the browser should show.
const CREATED = new Date(2026, 9, 14, 23, 30, 45).toISOString();

async function saveWithCreated(createdAt, ...edits) {
  apiFetch.mockImplementation(async (path) =>
    path.includes('getcompanies') ? respond(200, []) : respond(200, {}));
  let view;
  await act(async () => {
    view = render(<EditJobModal job={{ created_at: createdAt }} jobId={7} accessLevel={3} onClose={jest.fn()} onEdited={jest.fn()} />);
  });
  const input = view.container.querySelector('input[name="createdAt"]');
  const shown = input.value;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  for (const value of edits) {
    await act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  await act(async () => {
    view.container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  const [, { body }] = apiFetch.mock.calls.find(([path]) => path === '/internal/job/updatedetails');
  return { shown, body };
}

test('shows Created in local time and sends no createdAt when untouched', async () => {
  const { shown, body } = await saveWithCreated(CREATED);
  expect(shown).toBe('2026-10-14T23:30');
  expect(body).not.toHaveProperty('createdAt');
});

test('sends an edited Created as the matching UTC instant', async () => {
  const { body } = await saveWithCreated(CREATED, '2026-10-12T08:15');
  expect(body.createdAt).toBe(new Date(2026, 9, 12, 8, 15).toISOString());
});

test.each([
  ['cleared', ['']],
  ['changed back', ['2026-10-12T08:15', '2026-10-14T23:30']],
])('sends no createdAt when Created is %s', async (_name, edits) => {
  const { body } = await saveWithCreated(CREATED, ...edits);
  expect(body).not.toHaveProperty('createdAt');
});
