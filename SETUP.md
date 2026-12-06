# Setting up family sharing (one time)

The app works without this; games just stay on one phone. These steps create the
shared family database so every phone sees the same games.

## 1. Create the database (Phil does this, about 10 minutes)

1. Go to supabase.com and create a free account. Create a new project.
   It asks for a "database password": save it somewhere, but it is NOT the family password.
2. Open **SQL Editor**, start a new query, paste in everything from `supabase/setup.sql`, press **Run**.
3. Open **Authentication** and find the sign-up setting (under Sign In / Providers).
   Turn **OFF** "Allow new users to sign up". This matters: it keeps strangers from making their own login.
4. Open **Authentication > Users**, choose **Add user**, and create the one family login
   (an email and a password the family will share). Tick "Auto confirm user".
   To add another family later (a nephew, a teammate), add one more user here with its own
   email and password. Each login only ever sees the games it created.
5. Open **Project Settings > API** (or the **Connect** button) and copy two things:
   - the **Project URL**
   - the **publishable** key (older projects call it the **anon** key)
   Do NOT copy the "secret" or "service_role" key.

## 2. Put the two values in the app

They go in `config.js`. Then the app is re-published and each phone picks it up.

## 3. On each phone

Open the app, go to **Settings > Family account**, and sign in with the family email and password. Once per phone.

## How it behaves

- Games are always saved on the phone first. Syncing happens when there is a connection.
- A game and its taps travel together. If the same game is changed on two phones, the most recent change wins.
- A live game uploads about once a minute as a backup; other phones see it under "Being scored on another phone".
- Deleting a game on one phone removes it from the others at their next sync.
- Team names, jersey numbers and board on/off choices are per phone for now.
