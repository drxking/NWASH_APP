import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import AccountScreen from '../src/auth/AccountScreen';
import { Action } from '../src/auth/components';
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('account displays signup details with only a return action', async () => {
  const onBack = jest.fn();
  const session = {
    accessToken: 'token',
    user: {
      id: 'original-owner',
      fullName: 'Sam Example',
      phoneNumber: '+9779812345678',
      address: 'Kathmandu',
    },
  };
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(<AccountScreen session={session} onBack={onBack} />);
  });
  const content = JSON.stringify(tree.toJSON());
  expect(content).toContain('Sam Example');
  expect(content).toContain('+9779812345678');
  expect(content).toContain('Kathmandu');
  const actions = tree.root.findAllByType(Action);
  expect(actions.map(action => action.props.label)).toEqual([
    'Back to workspace',
  ]);
  await act(async () => actions[0].props.onPress());
  expect(onBack).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});
