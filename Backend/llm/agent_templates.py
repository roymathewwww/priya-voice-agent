"""Agent types and the starter flow text each one gets.

One list for the whole backend: the agent form's types, what a new agent's flow says, and the
team name in its greeting. Add a type here and in frontend-next/src/lib/agentTemplates.js.
"""

from __future__ import annotations

AGENT_TYPE_TEAMS = {
    "real_estate_sales": "Real Estate team",
    "finance": "Finance advisory team",
    "insurance": "Insurance advisory team",
    "education": "Education counselling team",
    "healthcare": "Patient care team",
    "recruitment": "Recruitment team",
    "custom": "team",
}

VALID_AGENT_TYPES = set(AGENT_TYPE_TEAMS)
DEFAULT_AGENT_TYPE = "real_estate_sales"

AGENT_TYPE_FLOW_TEXT = {
    "real_estate_sales": {
        "discovery_goal": "Find out whether they want to buy, rent or invest, the city or area, their budget, the property size they need and their timeline.",
        "discovery_say": "Are you looking to buy, rent or invest at the moment?",
        "next_goal": "Offer the next step: a site visit, a call from a property specialist, or the options on WhatsApp.",
        "next_say": "Would you like me to set up a site visit, or should a specialist call you with matching options?",
    },
    "finance": {
        "discovery_goal": "Find out which financial product they want (loan, credit card or investment), the amount or plan, broad eligibility such as income range or employment type, and their timeline. Never ask for OTPs, PINs, passwords or full card or account numbers.",
        "discovery_say": "Which financial product are you looking at, a loan, a credit card or an investment?",
        "next_goal": "Offer a callback from an authorised advisor and agree a good time.",
        "next_say": "Shall I have one of our advisors call you back with the details?",
    },
    "insurance": {
        "discovery_goal": "Find out the insurance type (health, life, motor or business), whether it's a renewal or a new policy, the renewal date or urgency, and who it should cover.",
        "discovery_say": "Is this about a health, life or motor policy?",
        "next_goal": "Offer to share plan options on WhatsApp or email, or a callback from an advisor.",
        "next_say": "Would you like the plan options on WhatsApp, or a quick call from an advisor?",
    },
    "education": {
        "discovery_goal": "Find out which course, program or exam they're interested in, their current education level, preferred city or online learning, and the budget if it comes up naturally.",
        "discovery_say": "Which course or program are you interested in?",
        "next_goal": "Offer a counselling session or a callback from a counsellor.",
        "next_say": "Shall I book a quick session with one of our counsellors?",
    },
    "healthcare": {
        "discovery_goal": "Find out what the appointment is for, the preferred doctor or department, and a preferred date and time. Never give medical advice.",
        "discovery_say": "What would you like to see the doctor about?",
        "next_goal": "Confirm the appointment slot and how they'd like the confirmation sent.",
        "next_say": "Shall I book that slot for you?",
    },
    "recruitment": {
        "discovery_goal": "Find out their current role, years of experience, notice period and expected salary, and whether they're open to the role.",
        "discovery_say": "Could you tell me a little about your current role?",
        "next_goal": "Offer to schedule the next interview round and agree a time.",
        "next_say": "Would you like me to schedule your next interview round?",
    },
    "custom": {
        "discovery_goal": "Follow your script: find out what the caller needs and collect the details this step lists.",
        "discovery_say": "How can I help you today?",
        "next_goal": "Agree the next step with the caller.",
        "next_say": "What would be the best next step for you?",
    },
}


def team_for(agent_type: str | None) -> str:
    return AGENT_TYPE_TEAMS.get(agent_type or "", "team")


def greeting_line(agent_name: str, agent_type: str | None) -> str:
    return f"Hello, this is {agent_name} from the {team_for(agent_type)}. Am I speaking with {{{{name}}}}?"


def greeting_instruction(agent_name: str) -> str:
    return f"Greet the caller warmly as {agent_name} and confirm you're speaking with the right person."


def legacy_greeting_lines(agent_name: str, agent_type: str | None) -> set[str]:
    """Greetings earlier versions wrote automatically, so a rename can tell them from custom text."""
    old_team = {
        "real_estate_sales": "Real Estate team",
        "finance": "Finance advisory team",
        "insurance": "Insurance advisory team",
        "education": "Education counselling team",
    }.get(agent_type or "", "Customer advisory team")
    return {
        greeting_line(agent_name, agent_type),
        f"Hello, this is {agent_name} from the {old_team}. Am I speaking with {{{{name}}}}?",
        f"Hello, this is {agent_name}. Am I speaking with {{{{name}}}}?",
    }


def legacy_greeting_instructions(agent_name: str) -> set[str]:
    return {
        greeting_instruction(agent_name),
        f"Greet the user warmly as {agent_name} and confirm identity using the lead name.",
    }
