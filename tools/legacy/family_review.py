"""Run privately on the reviewer's computer with Firebase Admin credentials."""
import argparse
import secrets

import firebase_admin
from firebase_admin import auth


def main():
    parser = argparse.ArgumentParser(description='Manage dedicated family accounts after manual review.')
    parser.add_argument('action', choices=['approve', 'revoke'])
    args = parser.parse_args()
    email = input('Parent email confirmed during review: ').strip()
    if not email:
        parser.error('An email is required')
    firebase_admin.initialize_app(options={'projectId': 'neurolab-dcdc8'})
    if args.action == 'approve':
        if input('Signed form and parent identity reviewed? Type APPROVE: ') != 'APPROVE':
            return
        # Create a separate account only. Never grant access to a pre-existing login.
        user = auth.create_user(email=email, password=secrets.token_urlsafe(40), disabled=True)
        auth.set_custom_user_claims(user.uid, {'familyApproved': True})
        auth.update_user(user.uid, disabled=False)
        print('Approved. Ask the parent to use Forgot password to choose a password.')
    else:
        user = auth.get_user_by_email(email)
        if (user.custom_claims or {}).get('familyApproved') is not True:
            parser.error('This is not an approved family account')
        if input('Disable family access? Type REVOKE: ') != 'REVOKE':
            return
        auth.update_user(user.uid, disabled=True)
        auth.revoke_refresh_tokens(user.uid)
        auth.set_custom_user_claims(user.uid, {})
        print('Disabled. Check retention and deletion requests separately.')


if __name__ == '__main__':
    main()
