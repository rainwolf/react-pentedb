// Reads one document from the server. RTK Query keeps showing the previous argument's data while
// the next one loads, and a cached error until its refetch starts; every "open X by id" bug came
// from trusting one of those. This hook is the only place that decides a result can be trusted.
import { useEffect, useState } from 'react';
import { useGameQuery, useCollectionGameQuery, useAnalysisQuery } from '../app/api';
import { documentTabId } from './documentRef';

function responseId(kind, data) {
  return Number(kind === 'analysis' ? data?.aid : data?.header?.gid);
}

// ref or null -> {response, isPending, error}: at most one of them is set, and always for exactly
// this reference.
export default function useDocument(ref) {
  const kind = ref ? ref.kind : null;
  const argsFor = (k) => (kind === k ? [ref.id, { skip: false }] : [undefined, { skip: true }]);
  const queries = {
    archive: useGameQuery(...argsFor('archive')),
    personal: useCollectionGameQuery(...argsFor('personal')),
    analysis: useAnalysisQuery(...argsFor('analysis')),
  };

  // The render that first sees a reference runs before its request goes out, so whatever the
  // cache holds then predates it. The query hooks send the request in their own effects, which
  // run before this one: once requestedKey matches, the query state is that of our request.
  const key = ref ? documentTabId(ref) : null;
  const [requestedKey, setRequestedKey] = useState(null);
  useEffect(() => setRequestedKey(key), [key]);

  if (!ref) return { response: undefined, isPending: false, error: null };
  const { data, error, isError, isFetching } = queries[kind];
  if (requestedKey === key && !isFetching) {
    if (isError) return { response: undefined, isPending: false, error };
    if (responseId(kind, data) === Number(ref.id)) return { response: data, isPending: false, error: null };
  }
  return { response: undefined, isPending: true, error: null };
}
