Groovix saves everything it must remember in this folder:
vouch counts, ticket numbers, the Groovix Shield "Trapped" count, security incidents, settings,
webhook messages, which updates were already posted and every count correction.

KEEP THIS FOLDER when you update the bot. Update zips never contain these files, so uploading a
new version over the old one cannot reset your counts.

backups/ holds one copy per day for the last 7 days. A file ending in .bak is the previous good copy.

If this folder is ever lost, the bot puts the files back from its #groovix-backup channel, and on
every start it also checks the vouches channel and the ticket channels so the counts match the server.

recoverytokens.json holds the approvals of members who let Groovix add them back after a rebuild. It is
locked with the bot's client secret and exists on this host only: it is never copied into the backup
channel, so it is lost if this folder is lost. recoverymap.json lists old and new channel and role IDs
after a rebuild.
