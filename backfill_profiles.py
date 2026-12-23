"""Optional, run once: make every existing account findable in username search right away.

Without this, each student becomes findable the next time they log in (the page asks the server for their
profile, and the server adds them). Anyone can hide their profile in the Profile tab.

Run it where the signup service already runs, the same way you ran reserve_existing():
    python backfill_profiles.py
"""
import re

from firebase_admin import auth

import public_profiles as profiles
import signup_registry as registry

NAME = re.compile(r'[A-Za-z0-9_]{3,20}')


def main():
    db = profiles.database()
    added = skipped = 0
    for user in auth.list_users(app=registry.app).iterate_all():
        name = (user.display_name or '').strip()
        if not NAME.fullmatch(name):
            skipped += 1
            continue
        owner = (profiles.name_ref(db, name).get().to_dict() or {}).get('uid')
        if owner != user.uid:
            skipped += 1                      # the username record doesn't belong to this account
            continue
        if profiles.profile_ref(db, user.uid).get().exists:
            continue                          # already set up, or deliberately hidden
        profiles.ensure_profile(db, user.uid, name, {})
        added += 1
    print(f'Made findable: {added}. Skipped (no valid username): {skipped}.')


if __name__ == '__main__':
    main()