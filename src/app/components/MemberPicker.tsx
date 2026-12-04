import { selectMember } from "../actions";
import { FAMILY_MEMBERS } from "../services";

/** "Who is cooking?" A plain form, so it works without JavaScript. */
export function MemberPicker() {
  return (
    <section className="card" aria-labelledby="picker-heading">
      <h1 id="picker-heading">Who is cooking?</h1>
      <p className="muted">
        Pick a family member. Anything you save will carry their name, so you can see who changed what. There is no password: this is a demo kitchen.
      </p>
      <form action={selectMember}>
        <ul className="picker">
          {FAMILY_MEMBERS.map((name) => (
            <li key={name}>
              <button type="submit" name="member" value={name}>
                {name}
              </button>
            </li>
          ))}
        </ul>
      </form>
    </section>
  );
}
